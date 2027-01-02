import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Calendar,
  ClipboardList,
  Database,
  FlaskConical,
  History,
  Inbox,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { getCityNameAr, MUSAFIR_CITIES } from '../data/mockMusafirData';
import {
  fetchCloudMusafirBookingsForPassenger,
  fetchCloudMusafirBookingsForProvider,
  fetchPublishedCloudMusafirTrips,
  isMusafirProductionEnv,
  isRealFirebaseProviderMode,
  matchProviderForFirebaseUser,
  persistMusafirHideMockFlag,
  persistMusafirSandboxFlag,
  readCachedMusafirAdminSession,
  readMusafirHideMockFlag,
  readMusafirSandboxFlag,
  resolveProviderLinkStatus,
  resolveVerifiedMusafirAdminSession,
  shouldShowMockMusafirTrips,
  signOutMusafirProvider,
  subscribeMusafirProviderAuth,
  subscribePrimaryMusafirAdminAuth,
  type VerifiedMusafirAdminSession,
} from '../storage/musafirAuth';
import {
  cacheCloudMusafirTrips,
  cancelMusafirBooking,
  deleteAllMusafirTrips,
  deleteSingleMusafirTripByAdmin,
  expireTimedOutMusafirBookings,
  getDeletedMusafirProviderIds,
  getMusafirAuditLogs,
  getMusafirBookings,
  getMusafirInquiryMessages,
  getMusafirInquiryThreads,
  getMusafirLedgerEntries,
  getMusafirManifest,
  getMusafirOutboxItems,
  getMusafirProviders,
  getMusafirTrips,
  persistActiveProviderId,
  pruneRemovedCloudMusafirTrips,
  purgeSandboxMusafirProviders,
  readStoredActiveProviderId,
  reconcileHistoricalBookingsToLedger,
  resetMusafirDemoData,
  updateBookingSettlementStatus,
  type MusafirActor,
} from '../storage/musafirDb';
import {
  createFirestoreMusafirAdapter,
  flushMusafirOutbox,
  syncSingleBookingOutbox,
} from '../storage/musafirSync';
import {
  BOOKING_STATUS_LABELS,
  COLLECTED_BY_LABELS,
  CUSTOMER_TYPE_LABELS,
  PROVIDER_TYPE_LABELS,
  SETTLEMENT_STATUS_LABELS,
  type MusafirAuditLogEntry,
  type MusafirBooking,
  type MusafirCityId,
  type MusafirFilterTab,
  type MusafirInquiryMessage,
  type MusafirInquiryThread,
  type MusafirLedgerEntry,
  type MusafirManifest,
  type MusafirOutboxItem,
  type MusafirProvider,
  type MusafirSyncSummary,
  type MusafirTrip,
  type RequiredDocumentType,
  type SettlementStatus,
} from '../types/musafir';
import { formatCurrencyAmount } from '../utils/musafirFinance';
import { resolveMusafirPermissions } from '../utils/musafirPermissions';
import {
  applyMusafirUiUpdate,
  detectMusafirUiVersionUpdate,
  MUSAFIR_UI_VERSION,
  MUSAFIR_UI_VERSION_LABEL,
  type MusafirUiUpdateCheck,
} from '../utils/musafirVersion';
import { AgencyOrdersPage } from './AgencyOrdersPage';
import { MusafirAuditPanel } from './MusafirAuditPanel';
import { MusafirBookingModal } from './MusafirBookingModal';
import { MusafirInquiryModal } from './MusafirInquiryModal';
import { MusafirManifestPrintView } from './MusafirManifestPrintView';
import type { MusafirBookingsSyncDiag } from './MusafirOrdersDiagnosticsNotice';
import { MusafirPassengerTransferCard } from './MusafirPassengerTransferCard';
import { MusafirProviderLogin } from './MusafirProviderLogin';
import { MusafirProviderManager } from './MusafirProviderManager';
import { MusafirTripCard } from './MusafirTripCard';
import { PersonalBusOrdersPage } from './PersonalBusOrdersPage';
import { PrivateCarOrdersPage } from './PrivateCarOrdersPage';

interface MusafirScreenProps {
  currentUser: {
    uid: string;
    fullName: string;
    phone: string;
  };
  isOnline: boolean;
  initialInquiryTarget?: {
    targetRole: 'customer' | 'provider';
    threadId: string;
    bookingId?: string;
    openSection?: 'inquiry' | 'orders' | 'bookings';
    nonce: number;
  } | null;
  onConsumeInquiryTarget?: () => void;
  onSwitchToLocal: () => void;
}

const FILTER_TABS: Array<{ id: MusafirFilterTab; label: string }> = [
  { id: 'all', label: 'الكل' },
  { id: 'agency', label: 'مكاتب سفريات' },
  { id: 'personal_bus', label: 'باصات شخصية' },
  { id: 'private_car', label: 'مركبات خاصة' },
];

export default function MusafirScreen({
  currentUser,
  isOnline,
  initialInquiryTarget,
  onConsumeInquiryTarget,
  onSwitchToLocal,
}: MusafirScreenProps) {
  const [trips, setTrips] = useState<MusafirTrip[]>([]);
  const [providers, setProviders] = useState<MusafirProvider[]>([]);
  const [deletedProviderIds, setDeletedProviderIds] = useState<string[]>([]);
  const [bookings, setBookings] = useState<MusafirBooking[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<MusafirLedgerEntry[]>([]);
  const [inquiryThreads, setInquiryThreads] = useState<MusafirInquiryThread[]>([]);
  const [inquiryMessages, setInquiryMessages] = useState<MusafirInquiryMessage[]>([]);
  const [auditLogs, setAuditLogs] = useState<MusafirAuditLogEntry[]>([]);
  const [outboxItems, setOutboxItems] = useState<MusafirOutboxItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [workspaceMode, setWorkspaceMode] = useState<'passenger' | 'providers' | 'orders'>('passenger');
  const [firebaseProviderUser, setFirebaseProviderUser] = useState<User | null>(null);
  const [sandboxSessionProviderId, setSandboxSessionProviderId] = useState<string | null>(() =>
    readMusafirSandboxFlag() ? readStoredActiveProviderId() : null,
  );
  const [sandboxEnabled, setSandboxEnabled] = useState<boolean>(() => readMusafirSandboxFlag());
  const [showingMockTrips, setShowingMockTrips] = useState(false);
  const [hasRealTrips, setHasRealTrips] = useState(false);

  const [viewTab, setViewTab] = useState<'trips' | 'bookings' | 'audit'>('trips');
  const [providerFilter, setProviderFilter] = useState<MusafirFilterTab>('all');
  const [originCityId, setOriginCityId] = useState<MusafirCityId | ''>('');
  const [destinationCityId, setDestinationCityId] = useState<MusafirCityId | ''>('');
  const [travelDate, setTravelDate] = useState('');

  const [activeBookingTripId, setActiveBookingTripId] = useState<string | null>(null);
  const [activeBookingTripSnapshot, setActiveBookingTripSnapshot] = useState<MusafirTrip | null>(null);
  const [activeBookingInquiryThreadId, setActiveBookingInquiryThreadId] = useState<string | null>(null);
  const [activeBookingRequiredDocType, setActiveBookingRequiredDocType] =
    useState<RequiredDocumentType | undefined>(undefined);
  const [activeInquiryTripId, setActiveInquiryTripId] = useState<string | null>(null);
  const [activeInquiryTripSnapshot, setActiveInquiryTripSnapshot] = useState<MusafirTrip | null>(null);
  const [providerInquiryDeepLink, setProviderInquiryDeepLink] = useState<{
    threadId: string;
    nonce: number;
  } | null>(null);
  const [activeManifest, setActiveManifest] = useState<MusafirManifest | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    tone: 'info' | 'error' | 'warning';
    text: string;
  } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [retryingBookingId, setRetryingBookingId] = useState<string | null>(null);
  const [lastSyncSummary, setLastSyncSummary] = useState<MusafirSyncSummary | null>(null);
  const [bookingsSyncDiag, setBookingsSyncDiag] = useState<MusafirBookingsSyncDiag | null>(null);
  const [uiUpdateCheck, setUiUpdateCheck] = useState<MusafirUiUpdateCheck | null>(null);
  const [uiUpdateDismissed, setUiUpdateDismissed] = useState(false);
  const [deleteAllTripsModalOpen, setDeleteAllTripsModalOpen] = useState(false);
  const [deletingAllTrips, setDeletingAllTrips] = useState(false);
  const [pendingDeleteTrip, setPendingDeleteTrip] = useState<MusafirTrip | null>(null);
  const [deletingSingleTrip, setDeletingSingleTrip] = useState(false);

  const notifyStatus = useCallback(
    (text: string, tone: 'info' | 'error' | 'warning' = 'info') => {
      setStatusNotice({ tone, text });
    },
    [],
  );

  const isProdEnv = useMemo(() => isMusafirProductionEnv(), []);
  const initialCachedAdmin = useMemo(
    () => readCachedMusafirAdminSession(currentUser.uid),
    [currentUser.uid],
  );
  const [verifiedAdminSession, setVerifiedAdminSession] =
    useState<VerifiedMusafirAdminSession | null>(() => initialCachedAdmin);
  const [adminSessionLoading, setAdminSessionLoading] = useState(() => !initialCachedAdmin);

  useEffect(() => {
    return subscribeMusafirProviderAuth((user) => {
      setFirebaseProviderUser(user);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    const checkVersion = async () => {
      const check = await detectMusafirUiVersionUpdate({ isOnline });
      if (!cancelled && check.hasUpdate) {
        setUiUpdateCheck(check);
      }
    };
    void checkVersion();
    const onFocus = () => {
      void checkVersion();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
    };
  }, [isOnline]);

  useEffect(() => {
    let cancelled = false;
    const refreshAdminSession = async () => {
      const session = await resolveVerifiedMusafirAdminSession(currentUser.uid);
      if (!cancelled) {
        setVerifiedAdminSession(session);
        setAdminSessionLoading(false);
      }
    };
    void refreshAdminSession();
    const unsubPrimary = subscribePrimaryMusafirAdminAuth(() => {
      void refreshAdminSession();
    });
    return () => {
      cancelled = true;
      unsubPrimary();
    };
  }, [currentUser.uid, isOnline]);

  const refreshAll = useCallback(async () => {
    await purgeSandboxMusafirProviders();
    await reconcileHistoricalBookingsToLedger();
    await expireTimedOutMusafirBookings();
    const [
      loadedProviders,
      loadedDeletedProviderIds,
      loadedBookings,
      loadedLedgerEntries,
      loadedInquiryThreads,
      loadedInquiryMessages,
      loadedLogs,
      loadedOutbox,
      localRealTrips,
    ] = await Promise.all([
      getMusafirProviders({
        allowSeed: false,
        includeSandbox: false,
      }),
      getDeletedMusafirProviderIds(),
      getMusafirBookings(),
      getMusafirLedgerEntries(),
      getMusafirInquiryThreads(),
      getMusafirInquiryMessages(),
      getMusafirAuditLogs(),
      getMusafirOutboxItems(),
      getMusafirTrips({ includeMockData: false, allowSeed: false }),
    ]);

    const deletedProviderIdSet = new Set(loadedDeletedProviderIds);
    const isProviderRemoved = (providerId?: string) => {
      const clean = (providerId ?? '').trim();
      if (!clean) return false;
      return deletedProviderIdSet.has(clean);
    };

    const targetProviderOwnerUid =
      firebaseProviderUser?.uid?.trim() ||
      (sandboxSessionProviderId
        ? loadedProviders.find((p) => p.id === sandboxSessionProviderId)?.ownerUid?.trim()
        : '') ||
      '';

    const cloudRes = isOnline
      ? await fetchPublishedCloudMusafirTrips(loadedProviders, {
          providerOwnerUid: targetProviderOwnerUid || undefined,
        })
      : {
          ok: false,
          trips: [] as MusafirTrip[],
          permissionDenied: false,
          offline: true,
          publicQueryOk: false,
          ownQueryOk: false,
        };

    const pendingDeletedTripIds = new Set(
      loadedOutbox
        .filter((o) => o.type === 'delete_trip' && o.status !== 'synced')
        .map((o) => o.tripId),
    );
    const pendingLocalTripMutationIds = new Set(
      loadedOutbox
        .filter(
          (o) =>
            (o.type === 'create_trip' ||
              o.type === 'update_trip' ||
              o.type === 'toggle_trip_publication') &&
            o.status !== 'synced',
        )
        .map((o) => o.tripId),
    );
    const cloudTripIds = new Set(cloudRes.trips.map((ct) => ct.id));
    const canPruneCloudTrips = cloudRes.ok && cloudRes.publicQueryOk === true;
    const staleCloudTripIds: string[] = [];

    const realTripsMap = new Map<string, MusafirTrip>();
    for (const t of localRealTrips) {
      if (canPruneCloudTrips && !cloudTripIds.has(t.id) && !pendingLocalTripMutationIds.has(t.id)) {
        const isOwnUnverifiedDraft =
          Boolean(targetProviderOwnerUid) &&
          (t.providerOwnerUid === targetProviderOwnerUid ||
            t.provider?.ownerUid === targetProviderOwnerUid) &&
          ((t.publicationStatus ?? 'published') !== 'published' || t.cloudSyncStatus !== 'synced') &&
          cloudRes.ownQueryOk !== true;
        if (!isOwnUnverifiedDraft) {
          staleCloudTripIds.push(t.id);
          continue;
        }
      }
      realTripsMap.set(t.id, t);
    }
    for (const ct of cloudRes.trips) {
      if (pendingDeletedTripIds.has(ct.id)) continue;
      const isCloudTripOrphaned =
        ct.orphanedProvider === true ||
        ct.publicationStatus === 'archived' ||
        isProviderRemoved(ct.providerId);
      const prevLocal = realTripsMap.get(ct.id);
      if (isCloudTripOrphaned) {
        if (prevLocal) {
          realTripsMap.set(ct.id, {
            ...prevLocal,
            publicationStatus: 'archived',
            archivedAt: prevLocal.archivedAt ?? ct.archivedAt,
            orphanedProvider: true,
            orphanedAt: prevLocal.orphanedAt ?? ct.orphanedAt,
          });
        }
        continue;
      }
      if (prevLocal) {
        const mergedPubStatus =
          ct.publicationStatus === 'paused' &&
          (prevLocal.publicationStatus === 'archived' || prevLocal.publicationStatus === 'draft')
            ? prevLocal.publicationStatus
            : ct.publicationStatus ?? prevLocal.publicationStatus;

        realTripsMap.set(ct.id, {
          ...prevLocal,
          ...ct,
          providerId: ct.providerId || prevLocal.providerId,
          providerOwnerUid:
            ct.providerOwnerUid ||
            ct.provider?.ownerUid ||
            prevLocal.providerOwnerUid ||
            prevLocal.provider?.ownerUid,
          provider: {
            ...prevLocal.provider,
            ...ct.provider,
            ownerUid:
              ct.provider?.ownerUid ||
              ct.providerOwnerUid ||
              prevLocal.provider?.ownerUid ||
              prevLocal.providerOwnerUid ||
              '',
            phone: ct.provider?.phone || prevLocal.provider?.phone || '',
          },
          notes: ct.notes ?? prevLocal.notes,
          parcelBasePrice: ct.parcelBasePrice ?? prevLocal.parcelBasePrice,
          parcelPerKgPrice: ct.parcelPerKgPrice ?? prevLocal.parcelPerKgPrice,
          maxParcelWeightKg: ct.maxParcelWeightKg ?? prevLocal.maxParcelWeightKg,
          estimatedDurationLabel:
            ct.estimatedDurationLabel && ct.estimatedDurationLabel !== 'حسب المسار'
              ? ct.estimatedDurationLabel
              : prevLocal.estimatedDurationLabel,
          stops: ct.stops.length > 0 ? ct.stops : prevLocal.stops,
          amenities: ct.amenities.length > 0 ? ct.amenities : prevLocal.amenities,
          tripScope: ct.tripScope ?? prevLocal.tripScope,
          publicationStatus: mergedPubStatus,
          archivedAt: mergedPubStatus === 'archived' ? prevLocal.archivedAt : undefined,
          commissionMode: prevLocal.commissionMode ?? ct.commissionMode,
          commissionValue: prevLocal.commissionValue ?? ct.commissionValue,
          commissionCurrency: prevLocal.commissionCurrency ?? ct.commissionCurrency,
          dataSource: 'cloud',
          cloudSyncStatus: 'synced',
          cloudSyncError: undefined,
        });
      } else {
        realTripsMap.set(ct.id, ct);
      }
    }
    const mergedRealTrips = Array.from(realTripsMap.values()).sort((a, b) =>
      `${a.departureDate} ${a.departureTime}`.localeCompare(`${b.departureDate} ${b.departureTime}`),
    );

    if (staleCloudTripIds.length > 0) {
      await pruneRemovedCloudMusafirTrips(staleCloudTripIds);
    }

    if (mergedRealTrips.length > 0) {
      await cacheCloudMusafirTrips(mergedRealTrips);
    }

    // Cloud-first bookings: pull directly from Firestore for the office/admin AND the current passenger.
    // Passenger bookings placed directly via submitMusafirBookingDirectToCloud are NOT saved locally.
    const cloudBookingsById = new Map<string, MusafirBooking>();
    if (isOnline && (targetProviderOwnerUid || verifiedAdminSession?.isAdmin)) {
      const cloudBookingsRes = await fetchCloudMusafirBookingsForProvider(
        loadedProviders,
        mergedRealTrips,
        {
          providerOwnerUid: targetProviderOwnerUid || undefined,
          isAdmin: verifiedAdminSession?.isAdmin === true,
        },
      );
      setBookingsSyncDiag({
        ok: cloudBookingsRes.ok,
        fetchedCount: cloudBookingsRes.bookings.length,
        permissionDenied: cloudBookingsRes.permissionDenied,
        offline: cloudBookingsRes.offline,
        errorMessage: cloudBookingsRes.errorMessage,
        source: cloudBookingsRes.source,
        checkedAt: new Date().toISOString(),
      });
      if (cloudBookingsRes.ok) {
        for (const cb of cloudBookingsRes.bookings) {
          cloudBookingsById.set(cb.id, cb);
        }
      }
    } else {
      setBookingsSyncDiag(null);
    }

    if (isOnline) {
      const passengerCloudRes = await fetchCloudMusafirBookingsForPassenger(
        loadedProviders,
        mergedRealTrips,
      );
      if (passengerCloudRes.ok) {
        for (const cb of passengerCloudRes.bookings) {
          if (!cloudBookingsById.has(cb.id)) {
            cloudBookingsById.set(cb.id, cb);
          }
        }
      }
    }

    const activeOutboxBookingIds = new Set(
      loadedOutbox
        .filter((o) => o.type === 'create_booking' && o.status !== 'synced')
        .map((o) => o.bookingId),
    );
    const localPendingFallbackBookings = loadedBookings.filter(
      (lb) =>
        (lb.syncState === 'pending_sync' || lb.syncState === 'conflict') &&
        activeOutboxBookingIds.has(lb.id) &&
        !lb.orphanedProvider &&
        lb.providerLifecycleStatus !== 'orphaned_provider' &&
        !lb.isArchived &&
        !isProviderRemoved(lb.providerId),
    );

    let mergedBookings = loadedBookings;
    if (cloudBookingsById.size > 0) {
      const normalizedCloudBookings: MusafirBooking[] = Array.from(
        cloudBookingsById.values(),
      ).map((cb) => {
        const isOrphanOrDeleted =
          cb.orphanedProvider === true ||
          cb.providerLifecycleStatus === 'orphaned_provider' ||
          isProviderRemoved(cb.providerId);
        if (!isOrphanOrDeleted) return cb;
        return {
          ...cb,
          isArchived: cb.financials.settlementStatus === 'settled' ? cb.isArchived : true,
          orphanedProvider: true,
          providerLifecycleStatus: 'orphaned_provider',
          orphanedAt: cb.orphanedAt ?? new Date().toISOString(),
          orphanedReason: cb.orphanedReason ?? 'مكتب محذوف',
        };
      });
      const byId = new Map<string, MusafirBooking>();
      // Keep historical local records strictly for admin audit inspection; for regular passengers preserve active pending Outbox fallback bookings
      if (verifiedAdminSession?.isAdmin) {
        for (const lb of loadedBookings) {
          byId.set(lb.id, lb);
        }
      } else {
        for (const lb of localPendingFallbackBookings) {
          byId.set(lb.id, lb);
        }
      }
      for (const cb of normalizedCloudBookings) {
        byId.set(cb.id, {
          ...byId.get(cb.id),
          ...cb,
          syncState: 'synced',
        });
      }
      mergedBookings = Array.from(byId.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      );
    } else if (isOnline && !verifiedAdminSession?.isAdmin) {
      mergedBookings = localPendingFallbackBookings.sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      );
    }

    const realExists = mergedRealTrips.length > 0;
    const allowMocks = shouldShowMockMusafirTrips({
      isProduction: isProdEnv,
      hasRealTrips: realExists,
      sandboxExplicitlyEnabled: sandboxEnabled,
      autoMockSuppressed: readMusafirHideMockFlag() || cloudRes.publicQueryOk === true,
    });

    const finalTrips = allowMocks
      ? await getMusafirTrips({ includeMockData: true, allowSeed: true })
      : mergedRealTrips;

    setHasRealTrips(realExists);
    setShowingMockTrips(allowMocks);
    setTrips(finalTrips);
    setProviders(loadedProviders);
    setDeletedProviderIds(loadedDeletedProviderIds);
    setBookings(mergedBookings);
    setLedgerEntries(loadedLedgerEntries);
    setInquiryThreads(loadedInquiryThreads);
    setInquiryMessages(loadedInquiryMessages);
    setAuditLogs(loadedLogs);
    setOutboxItems(loadedOutbox);
    setLoading(false);
  }, [
    isOnline,
    isProdEnv,
    sandboxEnabled,
    firebaseProviderUser?.uid,
    sandboxSessionProviderId,
    verifiedAdminSession?.isAdmin,
  ]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (workspaceMode === 'orders' && isOnline) {
      void refreshAll();
    }
  }, [workspaceMode, isOnline, refreshAll]);

  // Keep passenger/provider views fresh when returning to the browser tab after admin deletes trips elsewhere
  useEffect(() => {
    if (typeof document === 'undefined' || !isOnline) return;
    let lastCheckedAt = Date.now();
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastCheckedAt < 10_000) return;
      lastCheckedAt = now;
      void refreshAll();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isOnline, refreshAll]);

  const firebaseMatch = useMemo(
    () =>
      firebaseProviderUser
        ? matchProviderForFirebaseUser(providers, firebaseProviderUser)
        : { provider: null, matchedBy: null },
    [providers, firebaseProviderUser],
  );

  // Strict session resolution: real Firebase Auth ALWAYS takes priority over sandbox
  const activeAuthMode: 'firebase_auth' | 'local_sandbox' | null = firebaseProviderUser
    ? firebaseMatch.provider
      ? 'firebase_auth'
      : null
    : sandboxSessionProviderId
      ? 'local_sandbox'
      : null;

  const activeProvider = useMemo(() => {
    if (firebaseProviderUser) {
      const matched = firebaseMatch.provider;
      if (!matched) return null;
      return matched.ownerUid?.trim()
        ? matched
        : { ...matched, ownerUid: firebaseProviderUser.uid.trim() };
    }
    if (sandboxSessionProviderId) {
      return providers.find((p) => p.id === sandboxSessionProviderId) ?? null;
    }
    return null;
  }, [firebaseProviderUser, firebaseMatch.provider, sandboxSessionProviderId, providers]);

  const unlinkedAuthUser =
    firebaseProviderUser && !firebaseMatch.provider ? firebaseProviderUser : null;

  const isSystemOwner = verifiedAdminSession?.isAdmin === true;

  const adminActor: MusafirActor = useMemo(
    () => ({
      uid: verifiedAdminSession?.uid || currentUser.uid,
      label: currentUser.fullName || 'مستخدم مسافر',
      isAdmin: isSystemOwner,
    }),
    [verifiedAdminSession?.uid, isSystemOwner, currentUser.uid, currentUser.fullName],
  );

  // Route-level security gate: block provider/passenger accounts from staying on admin-only views
  useEffect(() => {
    if (adminSessionLoading) return;
    if (!isSystemOwner) {
      if (workspaceMode === 'providers') {
        setWorkspaceMode('passenger');
      }
      if (viewTab === 'audit') {
        setViewTab('trips');
      }
    }
  }, [adminSessionLoading, isSystemOwner, workspaceMode, viewTab]);

  // Safe periodic check for expired awaiting_payment bookings while mounted
  useEffect(() => {
    const timer = window.setInterval(() => {
      void expireTimedOutMusafirBookings().then((res) => {
        if (res.expiredCount > 0) {
          void refreshAll();
        }
      });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [refreshAll]);

  const providerActor: MusafirActor | null = useMemo(
    () =>
      activeProvider
        ? {
            uid:
              activeAuthMode === 'firebase_auth' && firebaseProviderUser
                ? firebaseProviderUser.uid
                : activeProvider.ownerUid,
            label: activeProvider.name,
            isAdmin: false,
          }
        : null,
    [activeProvider, activeAuthMode, firebaseProviderUser],
  );

  const handleSandboxLogin = (provider: MusafirProvider) => {
    setSandboxSessionProviderId(provider.id);
    persistActiveProviderId(provider.id);
    notifyStatus(`تم الدخول في الوضع التجريبي (local_sandbox) بحساب «${provider.name}».`);
  };

  const handleProviderSignOut = async () => {
    if (firebaseProviderUser) {
      await signOutMusafirProvider();
      setFirebaseProviderUser(null);
    }
    setSandboxSessionProviderId(null);
    persistActiveProviderId(null);
    notifyStatus('تم تسجيل خروج المزوّد دون التأثير على جلسة مشاوير عدن.');
  };

  const handleOpenProviderOrders = (providerId: string) => {
    const target = providers.find((p) => p.id === providerId);
    if (target && isRealFirebaseProviderMode(target.authLinkMode)) {
      if (firebaseProviderUser && firebaseMatch.provider?.id === target.id) {
        setWorkspaceMode('orders');
      } else {
        notifyStatus(
          `هذا المزوّد مرتبط بحساب Firebase Auth فعلي — يرجى تسجيل الدخول بحسابه لفتح لوحة طلباته.`,
          'warning',
        );
        setWorkspaceMode('orders');
      }
      return;
    }
    setSandboxSessionProviderId(providerId);
    persistActiveProviderId(providerId);
    setWorkspaceMode('orders');
  };

  const handleToggleSandboxPreview = (next: boolean) => {
    setSandboxEnabled(next);
    persistMusafirSandboxFlag(next);
    persistMusafirHideMockFlag(!next);
  };

  const activeBookingTrip = useMemo(
    () =>
      trips.find((t) => t.id === activeBookingTripId) ??
      (activeBookingTripSnapshot?.id === activeBookingTripId ? activeBookingTripSnapshot : null),
    [trips, activeBookingTripId, activeBookingTripSnapshot],
  );

  const activeInquiryTrip = useMemo(
    () =>
      trips.find((t) => t.id === activeInquiryTripId) ??
      (activeInquiryTripSnapshot?.id === activeInquiryTripId ? activeInquiryTripSnapshot : null),
    [trips, activeInquiryTripId, activeInquiryTripSnapshot],
  );

  useEffect(() => {
    if (!initialInquiryTarget || loading) return;
    if (initialInquiryTarget.openSection === 'orders') {
      setWorkspaceMode('orders');
      onConsumeInquiryTarget?.();
      return;
    }
    if (initialInquiryTarget.openSection === 'bookings') {
      setWorkspaceMode('passenger');
      setViewTab('bookings');
      onConsumeInquiryTarget?.();
      return;
    }
    if (initialInquiryTarget.targetRole === 'provider') {
      setWorkspaceMode('orders');
      setProviderInquiryDeepLink({
        threadId: initialInquiryTarget.threadId,
        nonce: initialInquiryTarget.nonce,
      });
      onConsumeInquiryTarget?.();
      return;
    }

    let cancelled = false;
    const openCustomerThread = async () => {
      setWorkspaceMode('passenger');
      let targetThread = inquiryThreads.find((t) => t.id === initialInquiryTarget.threadId);
      if (!targetThread) {
        const freshThreads = await getMusafirInquiryThreads();
        if (cancelled) return;
        setInquiryThreads(freshThreads);
        targetThread = freshThreads.find((t) => t.id === initialInquiryTarget.threadId);
      }
      if (!targetThread) {
        notifyStatus('تم فتح مسافر، لكن تعذّر العثور على سجل الاستفسار محلياً حالياً.', 'warning');
        onConsumeInquiryTarget?.();
        return;
      }

      const matchedTrip = trips.find((t) => t.id === targetThread!.tripId);
      const matchedProvider = providers.find((p) => p.id === targetThread!.providerId);
      const fallbackTrip: MusafirTrip = matchedTrip ?? {
        id: targetThread.tripId,
        providerId: targetThread.providerId,
        providerOwnerUid: targetThread.providerOwnerUid,
        provider: matchedProvider ?? {
          id: targetThread.providerId,
          ownerUid: targetThread.providerOwnerUid,
          username: targetThread.providerId,
          role: 'musafir_provider',
          authLinkMode: 'firebase_auth',
          providerType: 'agency',
          verificationStatus: 'verified',
          name: targetThread.providerName || 'مكتب السفريات',
          phone: '',
          branchCityId: 'aden',
          isActive: true,
          rating: 5,
          completedTrips: 0,
          commissionRate: 0.05,
          defaultCollectedBy: 'office',
        },
        vehicleCategory: 'coach_bus',
        vehicleModelLabel: targetThread.routeSummary || 'رحلة مسافر',
        plateNumber: '',
        amenities: [],
        bookingModel: 'seat_fixed',
        originCityId: 'aden',
        destinationCityId: 'sanaa',
        stops: [],
        departureDate: targetThread.departureDate,
        departureTime: targetThread.departureTime,
        estimatedArrivalTime: '',
        estimatedDurationLabel: targetThread.routeSummary || 'حسب المسار',
        currency: 'YER',
        seatPrice: 0,
        allowFullCharter: false,
        supportsParcels: false,
        totalSeats: 0,
        seats: [],
        parcelCount: 0,
        requiredDocumentType: targetThread.requiredDocumentType,
        updatedAt: targetThread.updatedAt,
        version: 1,
      };
      setActiveInquiryTripSnapshot(fallbackTrip);
      setActiveInquiryTripId(fallbackTrip.id);
      onConsumeInquiryTarget?.();
    };

    void openCustomerThread();
    return () => {
      cancelled = true;
    };
  }, [initialInquiryTarget, loading, inquiryThreads, trips, providers, notifyStatus, onConsumeInquiryTarget]);

  const deletedProviderIdSet = useMemo(
    () => new Set(deletedProviderIds),
    [deletedProviderIds],
  );

  const filteredTrips = useMemo(() => {
    return trips.filter((trip) => {
      const removedProvider =
        Boolean(trip.providerId) && deletedProviderIdSet.has(trip.providerId);
      if (
        trip.orphanedProvider ||
        removedProvider ||
        (trip.publicationStatus ?? 'published') !== 'published'
      ) {
        return false;
      }
      if (providerFilter === 'agency') {
        if (
          trip.provider.providerType !== 'agency' &&
          trip.provider.providerType !== 'hybrid_fleet'
        ) {
          return false;
        }
      } else if (providerFilter !== 'all') {
        if (trip.provider.providerType !== providerFilter) return false;
      }

      if (originCityId) {
        const matchesOrigin =
          trip.originCityId === originCityId ||
          trip.stops.some((s) => s.cityId === originCityId && s.pickupAllowed);
        if (!matchesOrigin) return false;
      }

      if (destinationCityId) {
        const matchesDest =
          trip.destinationCityId === destinationCityId ||
          trip.stops.some((s) => s.cityId === destinationCityId && s.dropoffAllowed);
        if (!matchesDest) return false;
      }

      if (travelDate && trip.departureDate !== travelDate) {
        return false;
      }

      return true;
    });
  }, [trips, providerFilter, originCityId, destinationCityId, travelDate, deletedProviderIdSet]);

  const passengerVisibleBookings = useMemo(
    () =>
      bookings.filter((b) => {
        const removedProvider =
          Boolean(b.providerId) && deletedProviderIdSet.has(b.providerId);
        return (
          !b.orphanedProvider &&
          b.providerLifecycleStatus !== 'orphaned_provider' &&
          !b.isArchived &&
          !removedProvider
        );
      }),
    [bookings, deletedProviderIdSet],
  );

  const activeBookingsCount = useMemo(
    () => passengerVisibleBookings.filter((b) => b.status !== 'cancelled').length,
    [passengerVisibleBookings],
  );

  const pendingSyncCount = useMemo(
    () => outboxItems.filter((i) => i.status === 'pending' || i.status === 'failed').length,
    [outboxItems],
  );

  const handleSwapCities = () => {
    const nextOrigin = destinationCityId;
    const nextDest = originCityId;
    setOriginCityId(nextOrigin);
    setDestinationCityId(nextDest);
  };

  const handleResetFilters = () => {
    setProviderFilter('all');
    setOriginCityId('');
    setDestinationCityId('');
    setTravelDate('');
  };

  const handleOpenManifest = async (trip: MusafirTrip) => {
    const manifest = await getMusafirManifest(trip.id);
    setActiveManifest(manifest);
  };

  const handleCancelBooking = async (bookingId: string) => {
    const res = await cancelMusafirBooking(bookingId, {
      id: currentUser.uid,
      label: currentUser.fullName || 'المستخدم المحلي',
    });
    notifyStatus(res.message, res.ok ? 'info' : 'error');
    await refreshAll();
  };

  const handleSettlementChange = async (bookingId: string, nextStatus: SettlementStatus) => {
    const res = await updateBookingSettlementStatus(bookingId, nextStatus, {
      id: currentUser.uid,
      label: currentUser.fullName || 'مسؤول التسوية',
      isAdmin: adminActor.isAdmin,
    });
    notifyStatus(res.message, res.ok ? 'info' : 'error');
    await refreshAll();
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const adapter = createFirestoreMusafirAdapter();
      const summary = await flushMusafirOutbox(adapter, { isOnline });
      setLastSyncSummary(summary);
      if (summary.offline) {
        notifyStatus('وضع الطيران نشط — ستبقى العمليات محفوظة في طابور Outbox.', 'warning');
      } else if (summary.conflicts > 0) {
        notifyStatus(
          `رُصد ${summary.conflicts} تعارض سعة (CAPACITY_CONFLICT) — راجع تبويب التدقيق.`,
          'error',
        );
      } else if (summary.permissionLimited) {
        notifyStatus(
          summary.messages[0] ||
            'العمليات محفوظة محلياً لكن رفضت السحابة الرفع بسبب الصلاحيات أو تطابق providerOwnerUid.',
          'error',
        );
      } else if (summary.deferred > 0 && summary.synced === 0) {
        notifyStatus(
          summary.messages[0] || 'تعذّرت مزامنة بعض العمليات مع السحابة — راجع سجل Outbox.',
          'error',
        );
      } else {
        notifyStatus(`تمت مزامنة ${summary.synced} عملية بنجاح.`, 'info');
      }
      await refreshAll();
    } finally {
      setSyncing(false);
    }
  };

  const handleRetryBookingSync = async (bookingId: string) => {
    setRetryingBookingId(bookingId);
    try {
      const adapter = createFirestoreMusafirAdapter();
      const res = await syncSingleBookingOutbox(bookingId, adapter, { isOnline });
      if (res.status === 'synced') {
        notifyStatus(
          isSystemOwner ? res.message : 'تم إرسال حجزك بنجاح إلى المكتب.',
          'info',
        );
      } else if (!isSystemOwner) {
        notifyStatus(
          'تم حفظ حجزك محلياً، وجارٍ متابعة الإرسال مع المكتب.',
          'warning',
        );
      } else if (res.status === 'pending') {
        notifyStatus(
          `${res.code ? `[${res.code}] ` : ''}${res.message}`,
          'warning',
        );
      } else {
        notifyStatus(
          `${res.code ? `[${res.code}] ` : ''}${res.message}`,
          'error',
        );
      }
      await refreshAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notifyStatus(`تعذّرت إعادة إرسال الحجز للمكتب: ${msg}`, 'error');
    } finally {
      setRetryingBookingId(null);
    }
  };

  const handleResetDemo = async () => {
    persistMusafirHideMockFlag(false);
    await resetMusafirDemoData();
    setLastSyncSummary(null);
    notifyStatus('تمت إعادة ضبط بيانات مسافر التجريبية (IndexedDB المستقلة فقط).');
    await refreshAll();
  };

  const handleConfirmDeleteAllTrips = async () => {
    if (!isSystemOwner || deletingAllTrips) return;
    setDeletingAllTrips(true);
    try {
      const res = await deleteAllMusafirTrips(adminActor);
      setSandboxEnabled(false);
      setDeleteAllTripsModalOpen(false);
      setLastSyncSummary(null);
      notifyStatus(
        res.message,
        !res.ok || res.cloudErrorMessage ? 'warning' : 'info',
      );
      await refreshAll();
    } catch (err) {
      notifyStatus(
        `تعذّر حذف الرحلات: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    } finally {
      setDeletingAllTrips(false);
    }
  };

  const handleConfirmDeleteSingleTrip = async () => {
    if (!isSystemOwner || !pendingDeleteTrip || deletingSingleTrip) return;
    setDeletingSingleTrip(true);
    try {
      const target = pendingDeleteTrip;
      const res = await deleteSingleMusafirTripByAdmin(target, adminActor);
      setPendingDeleteTrip(null);
      notifyStatus(
        res.message,
        !res.ok || res.cloudErrorMessage ? 'warning' : 'info',
      );
      await refreshAll();
    } catch (err) {
      notifyStatus(
        `تعذّر حذف الرحلة: ${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    } finally {
      setDeletingSingleTrip(false);
    }
  };

  return (
    <section dir="rtl" className="space-y-4 sm:space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            مسافر — النقل بين المحافظات
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>رحلات مكاتب السفريات والباصات والمركبات الخاصة</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 text-teal-800 dark:text-teal-300 font-medium">
              <Database className="w-3.5 h-3.5" />
              {isOnline ? 'إرسال مباشر للمكتب عبر الخادم' : 'لا يوجد اتصال بالإنترنت'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
              {MUSAFIR_UI_VERSION_LABEL} ({MUSAFIR_UI_VERSION})
            </span>
          </p>
        </div>

        {/* Top-Level Workspace Switcher */}
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="أقسام خدمة مسافر">
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === 'passenger'}
            onClick={() => setWorkspaceMode('passenger')}
            className={`min-h-[42px] px-3.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
              workspaceMode === 'passenger'
                ? 'bg-slate-900 text-white border-slate-900 dark:bg-teal-600 dark:border-teal-600'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            عرض الرحلات والحجز
          </button>
          {isSystemOwner && (
            <button
              type="button"
              role="tab"
              aria-selected={workspaceMode === 'providers'}
              onClick={() => setWorkspaceMode('providers')}
              className={`min-h-[42px] px-3.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
                workspaceMode === 'providers'
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-teal-600 dark:border-teal-600'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>إدارة المزوّدين والحسابات</span>
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={workspaceMode === 'orders'}
            onClick={() => setWorkspaceMode('orders')}
            className={`min-h-[42px] px-3.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
              workspaceMode === 'orders'
                ? 'bg-slate-900 text-white border-slate-900 dark:bg-teal-600 dark:border-teal-600'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            {activeProvider ? <Inbox className="w-3.5 h-3.5" /> : <KeyRound className="w-3.5 h-3.5" />}
            <span>{activeProvider ? 'لوحة قبول الطلبات' : 'دخول المزوّدين'}</span>
          </button>
        </div>
      </div>

      {/* Passenger Sub-Tabs */}
      {workspaceMode === 'passenger' && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setViewTab('trips')}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
              viewTab === 'trips'
                ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            الرحلات ({filteredTrips.length})
          </button>
          <button
            type="button"
            onClick={() => setViewTab('bookings')}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
              viewTab === 'bookings'
                ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            <span>حجوزاتي ({activeBookingsCount})</span>
          </button>
          {isSystemOwner && (
            <button
              type="button"
              onClick={() => setViewTab('audit')}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewTab === 'audit'
                  ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>التدقيق والمزامنة{pendingSyncCount > 0 ? ` (${pendingSyncCount})` : ''}</span>
            </button>
          )}
        </div>
      )}

      {uiUpdateCheck?.hasUpdate && !uiUpdateDismissed && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-300 dark:border-teal-800 bg-teal-50/90 dark:bg-teal-950/40 px-4 py-2.5 text-xs text-teal-950 dark:text-teal-100"
        >
          <span className="font-bold">
            يتوفر إصدار محدث لواجهة مسافر ({uiUpdateCheck.currentVersion}) لتجنب بقاء الكاش القديم في المتصفح.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                void applyMusafirUiUpdate(uiUpdateCheck.waitingRegistration);
              }}
              className="min-h-[34px] px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-bold cursor-pointer"
            >
              تحديث الواجهة الآن
            </button>
            <button
              type="button"
              onClick={() => setUiUpdateDismissed(true)}
              aria-label="تجاهل إشعار التحديث"
              className="p-1 hover:opacity-80 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {statusNotice && (
        <div
          role={statusNotice.tone === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            statusNotice.tone === 'error'
              ? 'border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/45 text-rose-900 dark:text-rose-200 font-bold'
              : statusNotice.tone === 'warning'
                ? 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 text-amber-950 dark:text-amber-200'
                : 'border-teal-200 dark:border-teal-900 bg-teal-50/70 dark:bg-teal-950/30 text-teal-900 dark:text-teal-200'
          }`}
        >
          <span className="flex items-center gap-2">
            {statusNotice.tone === 'error' && (
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-700 dark:text-rose-400" />
            )}
            <span>{statusNotice.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            aria-label="إغلاق التنبيه"
            className="p-1 hover:opacity-80 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {workspaceMode === 'providers' && isSystemOwner ? (
        <MusafirProviderManager
          providers={providers}
          trips={trips}
          bookings={bookings}
          ledgerEntries={ledgerEntries}
          actor={adminActor}
          adminChecking={adminSessionLoading}
          onRefresh={refreshAll}
          onOpenProviderOrders={handleOpenProviderOrders}
          onNotify={notifyStatus}
        />
      ) : workspaceMode === 'orders' ? (
        !activeProvider || !providerActor ? (
          <MusafirProviderLogin
            providers={providers}
            allowSandboxLogin={false}
            unlinkedAuthUser={unlinkedAuthUser}
            onFirebaseSignedIn={(user) => {
              setFirebaseProviderUser(user);
              setSandboxSessionProviderId(null);
              const matched = matchProviderForFirebaseUser(providers, user).provider;
              if (matched) {
                notifyStatus(
                  matched.isActive && resolveProviderLinkStatus(matched) === 'linked'
                    ? `مرحباً «${matched.name}» — تم التحقق وفتح لوحة طلباتك المعزولة.`
                    : `حساب «${matched.name}» موقوف أو بانتظار التفعيل من المسؤول.`,
                  matched.isActive && resolveProviderLinkStatus(matched) === 'linked'
                    ? 'info'
                    : 'warning',
                );
              }
            }}
            onSandboxLogin={handleSandboxLogin}
            onSignOutUnlinked={handleProviderSignOut}
          />
        ) : (
          <div className="space-y-4">
            {/* Authenticated Provider Session Header with Sign Out */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 min-w-0">
                {activeAuthMode === 'firebase_auth' ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <FlaskConical className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-bold text-slate-900 dark:text-white truncate">
                      {activeProvider.name}
                    </span>
                    {activeAuthMode === 'firebase_auth' ? (
                      <span className="rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-300">
                        حساب فعلي (Firebase Auth)
                      </span>
                    ) : (
                      <span className="rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                        وضع تجريبي (local_sandbox)
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 mt-0.5">
                    <span>{PROVIDER_TYPE_LABELS[activeProvider.providerType]}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular" dir="ltr">{activeProvider.username}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular" dir="ltr">{providerActor.uid}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    void handleProviderSignOut();
                  }}
                  className="min-h-[40px] px-3.5 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>تسجيل الخروج</span>
                </button>
              </div>
            </div>

            {activeAuthMode === 'firebase_auth' &&
              (!activeProvider.isActive ||
                resolveProviderLinkStatus(activeProvider) === 'pending_link') && (
                <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/35 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-200">
                  <Lock className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-extrabold">
                      تنبيه حالة الحساب: «{activeProvider.name}» موقوف أو بانتظار التفعيل الكامل
                    </p>
                    <p className="text-[11px] opacity-90">
                      تبقى رحلاتك وطلباتك الحالية ظاهرة أدناه للمراجعة والمتابعة؛ تواصل مع إدارة المنصة لتفعيل استقبال رحلات جديدة.
                    </p>
                  </div>
                </div>
              )}

            {(() => {
              const screenPerms = resolveMusafirPermissions({
                actor: adminActor,
                adminSession: verifiedAdminSession,
                provider: activeProvider,
                activeProviderOwnerUid: providerActor.uid,
                activeAuthMode,
              });
              return activeProvider.providerType === 'personal_bus' ? (
                <PersonalBusOrdersPage
                  provider={activeProvider}
                  trips={trips}
                  bookings={bookings}
                  ledgerEntries={ledgerEntries}
                  inquiryThreads={inquiryThreads}
                  inquiryMessages={inquiryMessages}
                  actor={providerActor}
                  canEditCommission={screenPerms.canEditCommission}
                  bookingsSyncDiag={bookingsSyncDiag}
                  initialSectionTab={providerInquiryDeepLink ? 'inquiries' : undefined}
                  initialInquiryThreadId={providerInquiryDeepLink?.threadId}
                  initialInquiryNonce={providerInquiryDeepLink?.nonce}
                  onRefresh={refreshAll}
                  onOpenManifest={(t) => {
                    void handleOpenManifest(t);
                  }}
                  onNotify={notifyStatus}
                />
              ) : activeProvider.providerType === 'private_car' ? (
                <PrivateCarOrdersPage
                  provider={activeProvider}
                  trips={trips}
                  bookings={bookings}
                  ledgerEntries={ledgerEntries}
                  inquiryThreads={inquiryThreads}
                  inquiryMessages={inquiryMessages}
                  actor={providerActor}
                  canEditCommission={screenPerms.canEditCommission}
                  bookingsSyncDiag={bookingsSyncDiag}
                  initialSectionTab={providerInquiryDeepLink ? 'inquiries' : undefined}
                  initialInquiryThreadId={providerInquiryDeepLink?.threadId}
                  initialInquiryNonce={providerInquiryDeepLink?.nonce}
                  onRefresh={refreshAll}
                  onOpenManifest={(t) => {
                    void handleOpenManifest(t);
                  }}
                  onNotify={notifyStatus}
                />
              ) : (
                <AgencyOrdersPage
                  provider={activeProvider}
                  trips={trips}
                  bookings={bookings}
                  ledgerEntries={ledgerEntries}
                  inquiryThreads={inquiryThreads}
                  inquiryMessages={inquiryMessages}
                  actor={providerActor}
                  canEditCommission={screenPerms.canEditCommission}
                  bookingsSyncDiag={bookingsSyncDiag}
                  initialSectionTab={providerInquiryDeepLink ? 'inquiries' : undefined}
                  initialInquiryThreadId={providerInquiryDeepLink?.threadId}
                  initialInquiryNonce={providerInquiryDeepLink?.nonce}
                  onRefresh={refreshAll}
                  onOpenManifest={(t) => {
                    void handleOpenManifest(t);
                  }}
                  onNotify={notifyStatus}
                />
              );
            })()}
          </div>
        )
      ) : viewTab === 'trips' ? (
        <>
          {/* Search & Quick Filters */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3.5">
            <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_190px] gap-2.5 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  من مدينة
                </label>
                <select
                  value={originCityId}
                  onChange={(e) => setOriginCityId(e.target.value as MusafirCityId | '')}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                >
                  <option value="">كل المدن</option>
                  {MUSAFIR_CITIES.map((city) => (
                    <option key={city.cityId} value={city.cityId}>
                      {city.nameAr} — {city.governorateAr}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={handleSwapCities}
                aria-label="تبديل مدينة الانطلاق والوصول"
                className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-slate-700 flex items-center justify-center cursor-pointer self-end"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  إلى مدينة
                </label>
                <select
                  value={destinationCityId}
                  onChange={(e) => setDestinationCityId(e.target.value as MusafirCityId | '')}
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                >
                  <option value="">كل الوجهات</option>
                  {MUSAFIR_CITIES.map((city) => (
                    <option key={city.cityId} value={city.cityId}>
                      {city.nameAr} — {city.governorateAr}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  تاريخ السفر
                </label>
                <div className="relative">
                  <Calendar className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="date"
                    value={travelDate}
                    onChange={(e) => setTravelDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-9 pl-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="تصفية حسب نوع المزود">
                {FILTER_TABS.map((tab) => {
                  const active = providerFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setProviderFilter(tab.id)}
                      className={`min-h-[40px] px-3.5 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                          : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-teal-400'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(providerFilter !== 'all' || originCityId || destinationCityId || travelDate) && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>مسح الفلاتر</span>
                  </button>
                )}
                {isSystemOwner && (
                  <button
                    type="button"
                    onClick={() => setDeleteAllTripsModalOpen(true)}
                    disabled={deletingAllTrips}
                    className="min-h-[38px] px-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف جميع الرحلات</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Trips Grid */}
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-14 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-teal-700 dark:text-teal-400" />
              <span>جارٍ تحميل رحلات مسافر من قاعدة البيانات المحلية...</span>
            </div>
          ) : filteredTrips.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
              <Search className="w-8 h-8 mx-auto text-slate-400" />
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                {trips.length === 0
                  ? 'لا توجد رحلات منشورة فعلياً حالياً'
                  : 'لا توجد رحلات مطابقة لخيارات البحث الحالية'}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {trips.length === 0
                  ? 'البيانات التجريبية مخفية تلقائياً في وضع الإنتاج. يمكن للمزوّدين تسجيل الدخول لنشر رحلاتهم الحقيقية.'
                  : 'جرّب توسيع الوجهات أو مسح تاريخ السفر لعرض كافة الرحلات بين المحافظات.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {trips.length === 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setWorkspaceMode('orders')}
                      className="min-h-[42px] px-4 rounded-xl bg-teal-700 text-white text-xs font-bold cursor-pointer"
                    >
                      دخول المزوّدين ونشر رحلة
                    </button>
                    {!isProdEnv && (
                      <button
                        type="button"
                        onClick={() => handleToggleSandboxPreview(true)}
                        className="min-h-[42px] px-4 rounded-xl border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs font-bold cursor-pointer"
                      >
                        تفعيل معاينة البيانات التجريبية
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="min-h-[42px] px-4 rounded-xl bg-teal-700 text-white text-xs font-bold cursor-pointer"
                  >
                    عرض جميع الرحلات
                  </button>
                )}
                <button
                  type="button"
                  onClick={onSwitchToLocal}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold cursor-pointer"
                >
                  العودة لمشاوير عدن
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredTrips.map((trip) => (
                <MusafirTripCard
                  key={trip.id}
                  trip={trip}
                  onBook={(t) => {
                    setActiveBookingInquiryThreadId(null);
                    setActiveBookingRequiredDocType(undefined);
                    setActiveBookingTripSnapshot(t);
                    setActiveBookingTripId(t.id);
                  }}
                  onInquire={(t) => {
                    setActiveInquiryTripSnapshot(t);
                    setActiveInquiryTripId(t.id);
                  }}
                  onOpenManifest={(t) => {
                    void handleOpenManifest(t);
                  }}
                  onDeleteTrip={isSystemOwner ? (t) => setPendingDeleteTrip(t) : undefined}
                />
              ))}
            </div>
          )}

          {/* Footer Data-Source Status & Sandbox Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              {showingMockTrips
                ? 'معاينة تجريبية (mockMusafirData) — تُخفى تلقائياً في وضع الإنتاج أو فور نشر أول رحلة حقيقية.'
                : hasRealTrips
                  ? 'يتم عرض الرحلات الحقيقية فقط (تم إخفاء البيانات التجريبية تلقائياً).'
                  : 'وضع الإنتاج نشط: البيانات التجريبية مخفية تماماً عن المسافرين.'}
            </span>
            {showingMockTrips && (
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleToggleSandboxPreview(false)}
                  className="text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 underline cursor-pointer"
                >
                  إخفاء التجريبي
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void handleResetDemo();
                  }}
                  className="text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 underline cursor-pointer"
                >
                  إعادة ضبط بيانات تجربة مسافر
                </button>
              </div>
            )}
          </div>
        </>
      ) : viewTab === 'bookings' ? (
        <div className="space-y-3">
          {passengerVisibleBookings.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-2">
              <ClipboardList className="w-8 h-8 mx-auto text-slate-400" />
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                لا توجد حجوزات أو طرود مسجلة بعد
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                أي مقعد أو مركبة كاملة أو طرد تقوم بحجزه سيُحفظ هنا ويعمل بدون إنترنت.
              </p>
            </div>
          ) : (
            passengerVisibleBookings.map((bk) => {
              const outboxItem = outboxItems.find(
                (o) =>
                  o.type === 'create_booking' &&
                  (o.bookingId === bk.id || o.idempotencyKey === `${bk.id}:create`),
              );
              const isCloudSynced =
                bk.syncState === 'synced' || outboxItem?.status === 'synced';
              const syncCode = outboxItem?.conflictCode;
              const isSyncConflict =
                !isCloudSynced &&
                (bk.syncState === 'conflict' ||
                  outboxItem?.status === 'conflict' ||
                  syncCode === 'OWNER_UID_MISMATCH');
              const isSyncFailed =
                !isCloudSynced && !isSyncConflict && outboxItem?.status === 'failed';
              const syncErrorText = outboxItem?.lastError || bk.lastSyncError;
              const isRetryingThis = retryingBookingId === bk.id;

              return (
                <div
                  key={bk.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                      <span className="font-mono-tabular font-extrabold text-teal-800 dark:text-teal-300">
                        {bk.referenceCode}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {bk.routeSummary}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span
                        className={`text-xs font-semibold ${
                          bk.status === 'cancelled' ||
                          bk.status === 'rejected' ||
                          bk.status === 'cancelled_payment_timeout'
                            ? 'text-rose-700 dark:text-rose-400'
                            : bk.status === 'pending_negotiation' || bk.status === 'awaiting_payment'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {BOOKING_STATUS_LABELS[bk.status]}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span
                        className={`text-[11px] font-bold ${
                          isCloudSynced
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : isSyncConflict || isSyncFailed
                              ? 'text-rose-700 dark:text-rose-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {isCloudSynced
                          ? 'مزامَن سحابياً مع المكتب'
                          : !isSystemOwner
                            ? 'محفوظ محلياً · جارٍ المتابعة مع المكتب'
                            : isSyncConflict
                              ? `تعارض إرسال${syncCode ? ` (${syncCode})` : ''}`
                              : isSyncFailed
                                ? `تعذّر الإرسال للمكتب${syncCode ? ` (${syncCode})` : ''}`
                                : 'بانتظار المزامنة (Outbox)'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400">
                      <span>
                        {bk.kind === 'parcel'
                          ? `طرد (${bk.shipment?.weightKg ?? 0} كجم) إلى ${bk.shipment?.recipientName ?? ''}`
                          : bk.kind === 'full_vehicle'
                            ? `مركبة كاملة (${bk.seatNumbers.length} مقاعد مقفلة) — ${bk.passenger?.fullName ?? ''}`
                            : `مقاعد: ${bk.seatNumbers.join(', ')} — ${bk.passenger?.fullName ?? ''}`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{CUSTOMER_TYPE_LABELS[bk.customerType]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        {bk.departureDate} ({bk.departureTime})
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono-tabular font-bold text-slate-800 dark:text-slate-200">
                        {formatCurrencyAmount(bk.financials.subtotalAmount, bk.financials.currency)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">
                        عمولة: {formatCurrencyAmount(bk.financials.commissionAmount, bk.financials.currency)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{COLLECTED_BY_LABELS[bk.financials.collectedBy]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{SETTLEMENT_STATUS_LABELS[bk.financials.settlementStatus]}</span>
                    </div>

                    <MusafirPassengerTransferCard
                      booking={bk}
                      fallbackBanks={providers.find((p) => p.id === bk.providerId)?.banks}
                      currentUser={{
                        uid: currentUser.uid,
                        fullName: currentUser.fullName,
                      }}
                      onSubmitted={() => {
                        void refreshAll();
                      }}
                      onNotify={notifyStatus}
                      onExpired={() => {
                        void refreshAll();
                      }}
                    />

                    {!isCloudSynced && bk.status !== 'cancelled_payment_timeout' && (
                      <div
                        className={`mt-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] leading-relaxed ${
                          isSyncConflict || isSyncFailed
                            ? 'border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/35 text-rose-800 dark:text-rose-200'
                            : 'border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200'
                        }`}
                      >
                        {isSystemOwner ? (
                          <>
                            <span className="font-bold">محفوظ محلياً (IndexedDB) — لم يصل للمكتب بعد. </span>
                            {syncErrorText && <span>{syncErrorText}</span>}
                          </>
                        ) : (
                          <span>تم حفظ حجزك محلياً، وجارٍ متابعة الإرسال مع المكتب.</span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!isCloudSynced && bk.status !== 'cancelled' && bk.status !== 'cancelled_payment_timeout' && (
                      <button
                        type="button"
                        disabled={isRetryingThis}
                        onClick={() => {
                          void handleRetryBookingSync(bk.id);
                        }}
                        className="min-h-[40px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 dark:bg-teal-600 dark:disabled:bg-slate-800 text-white disabled:text-slate-500 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                      >
                        {isRetryingThis ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>{isRetryingThis ? 'جارٍ الإرسال...' : 'إعادة إرسال للمكتب الآن'}</span>
                      </button>
                    )}

                    {bk.status !== 'cancelled' && bk.status !== 'cancelled_payment_timeout' && (
                      <>
                        {isSystemOwner && (
                          <select
                            aria-label={`تحديث حالة التسوية للحجز ${bk.referenceCode}`}
                            value={bk.financials.settlementStatus}
                            onChange={(e) => {
                              void handleSettlementChange(bk.id, e.target.value as SettlementStatus);
                            }}
                            className="min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200"
                          >
                            {(Object.keys(SETTLEMENT_STATUS_LABELS) as SettlementStatus[]).map((st) => (
                              <option key={st} value={st}>
                                {SETTLEMENT_STATUS_LABELS[st]}
                              </option>
                            ))}
                          </select>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            void handleCancelBooking(bk.id);
                          }}
                          className="min-h-[40px] px-3 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{bk.kind === 'full_vehicle' ? 'إلغاء وفك القفل' : 'إلغاء وتحرير'}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : isSystemOwner ? (
        <MusafirAuditPanel
          outboxItems={outboxItems}
          auditLogs={auditLogs}
          providers={providers}
          syncing={syncing}
          isOnline={isOnline}
          lastSyncSummary={lastSyncSummary}
          adminActor={adminActor}
          onSyncNow={() => {
            void handleSyncNow();
          }}
          onRecordsCleaned={() => {
            void refreshAll();
          }}
        />
      ) : null}

      {/* Customer Inquiry Modal (Pre-Booking Inquiry Only) */}
      {activeInquiryTrip && (
        <MusafirInquiryModal
          trip={activeInquiryTrip}
          currentUser={currentUser}
          threads={inquiryThreads}
          messages={inquiryMessages}
          isOnline={isOnline}
          onClose={() => {
            setActiveInquiryTripId(null);
            setActiveInquiryTripSnapshot(null);
          }}
          onProceedToBooking={(t, threadId, requiredDocType) => {
            setActiveInquiryTripId(null);
            setActiveInquiryTripSnapshot(null);
            setActiveBookingInquiryThreadId(threadId);
            setActiveBookingRequiredDocType(requiredDocType);
            setActiveBookingTripSnapshot(t);
            setActiveBookingTripId(t.id);
          }}
          onRefresh={refreshAll}
          onNotify={notifyStatus}
        />
      )}

      {/* Booking Modal */}
      {activeBookingTrip && (
        <MusafirBookingModal
          trip={activeBookingTrip}
          currentUser={currentUser}
          existingBookings={bookings}
          isAdmin={isSystemOwner}
          inquiryThreadId={activeBookingInquiryThreadId ?? undefined}
          requiredDocumentType={activeBookingRequiredDocType}
          onClose={() => {
            setActiveBookingTripId(null);
            setActiveBookingTripSnapshot(null);
            setActiveBookingInquiryThreadId(null);
            setActiveBookingRequiredDocType(undefined);
          }}
          onBooked={async (updatedTrip, booking) => {
            setTrips((prev) => prev.map((t) => (t.id === updatedTrip.id ? updatedTrip : t)));
            setBookings((prev) =>
              [booking, ...prev.filter((b) => b.id !== booking.id)].sort((a, b) =>
                b.createdAt.localeCompare(a.createdAt),
              ),
            );
            notifyStatus(
              booking.syncState === 'pending_sync'
                ? `تم حفظ طلبك محلياً (${booking.referenceCode}) بانتظار الإرسال التلقائي للمكتب.`
                : `تم إرسال حجزك (${booking.referenceCode}) بنجاح إلى المكتب.`,
              booking.syncState === 'pending_sync' ? 'warning' : 'info',
            );
            await refreshAll();
          }}
          onCloudFailure={(failure) => {
            if (isSystemOwner) {
              setBookingsSyncDiag({
                ok: false,
                fetchedCount: 0,
                permissionDenied: failure.code === 'PERMISSION_DENIED',
                offline: failure.code === 'NETWORK_UNAVAILABLE',
                errorMessage: failure.diagnosticDetail || failure.message,
                source: 'primary_auth',
                checkedAt: new Date().toISOString(),
              });
            }
          }}
          onTripRefreshed={refreshAll}
        />
      )}

      {/* Checkpoint-ready Printable Manifest Preview */}
      {activeManifest && (
        <MusafirManifestPrintView
          manifest={activeManifest}
          onClose={() => setActiveManifest(null)}
        />
      )}

      {/* Admin-only confirmation modal for deleting all existing/saved trips */}
      {deleteAllTripsModalOpen && isSystemOwner && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-all-trips-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
        >
          <div
            dir="rtl"
            className="w-full max-w-md rounded-2xl border border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 text-rose-700 dark:text-rose-400">
                <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/60 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 id="delete-all-trips-title" className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                    حذف جميع الرحلات الموجودة والمحفوظة
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    إجراء إداري نهائي لصاحب النظام
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingAllTrips}
                onClick={() => setDeleteAllTripsModalOpen(false)}
                aria-label="إغلاق النافذة"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-xs text-amber-950 dark:text-amber-200 space-y-1.5 leading-relaxed">
              <p className="font-bold">سيتم تنفيذ ما يلي:</p>
              <ul className="list-disc list-inside space-y-0.5">
                <li>حذف جميع الرحلات المحفوظة محلياً (حالياً: {trips.length} رحلة) وكشوفها.</li>
                <li>حذف جميع الرحلات الموجودة في السحابة (Firestore: musafirTrips).</li>
                <li>تنظيف عمليات الرحلات المعلّقة في Outbox وإخفاء الرحلات التجريبية تلقائياً.</li>
                <li className="text-emerald-800 dark:text-emerald-300 font-semibold">
                  لن يتم حذف قيود الدفتر المحاسبي أو سجل التدقيق التاريخي.
                </li>
              </ul>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingAllTrips}
                onClick={() => setDeleteAllTripsModalOpen(false)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={deletingAllTrips}
                onClick={() => {
                  void handleConfirmDeleteAllTrips();
                }}
                className="min-h-[42px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-400 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                {deletingAllTrips ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>{deletingAllTrips ? 'جارٍ الحذف...' : 'تأكيد حذف جميع الرحلات'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin-only confirmation modal for deleting a single trip */}
      {pendingDeleteTrip && isSystemOwner && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-single-trip-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
        >
          <div
            dir="rtl"
            className="w-full max-w-md rounded-2xl border border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 p-5 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 text-rose-700 dark:text-rose-400">
                <div className="w-10 h-10 rounded-xl bg-rose-100 dark:bg-rose-950/60 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 id="delete-single-trip-title" className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                    حذف الرحلة
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {pendingDeleteTrip.provider.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingSingleTrip}
                onClick={() => setPendingDeleteTrip(null)}
                aria-label="إغلاق النافذة"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
              <p className="font-bold text-slate-900 dark:text-white">
                {getCityNameAr(pendingDeleteTrip.originCityId)} ← {getCityNameAr(pendingDeleteTrip.destinationCityId)}
              </p>
              <p className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                {pendingDeleteTrip.departureDate} · {pendingDeleteTrip.departureTime}
              </p>
            </div>

            <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              سيتم حذف هذه الرحلة محلياً (IndexedDB) ومن السحابة (Firestore) مع كشفها وعناصر Outbox المرتبطة بها، دون حذف قيود الدفتر المحاسبي أو سجل التدقيق.
            </p>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingSingleTrip}
                onClick={() => setPendingDeleteTrip(null)}
                className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={deletingSingleTrip}
                onClick={() => {
                  void handleConfirmDeleteSingleTrip();
                }}
                className="min-h-[42px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-400 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                {deletingSingleTrip ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>{deletingSingleTrip ? 'جارٍ الحذف...' : 'تأكيد الحذف'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
