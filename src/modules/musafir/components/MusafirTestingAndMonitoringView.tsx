import { useEffect, useMemo, useState } from 'react';
import { 
  CheckCircle2, 
  XCircle, 
  Play, 
  ShieldCheck, 
  Activity, 
  RefreshCw, 
  AlertTriangle,
  FileCheck2,
  Database,
  Search,
  Trash2
} from 'lucide-react';
import { runMusafirTestSuite, type MusafirTestResult } from '../utils/musafirTestSuite';
import { MUSAFIR_UI_VERSION, MUSAFIR_UI_VERSION_LABEL } from '../utils/musafirVersion';
import { resolveProviderLinkStatus } from '../storage/musafirAuth';
import {
  cleanupOrphanedMusafirRecords,
  getAdminBookingFailureDiagnostics,
  getDeletedMusafirProviderIds,
  getMusafirOutboxItems,
  getOrphanedMusafirSummary,
  type AdminBookingFailureDiagnostic,
  type CleanupOrphanedMusafirResult,
  type MusafirActor,
  type OrphanedMusafirSummary,
} from '../storage/musafirDb';
import {
  MUSAFIR_CLOUD_COLLECTIONS,
  createFirestoreMusafirAdapter,
  syncSingleBookingOutbox,
  type SingleBookingSyncResult,
} from '../storage/musafirSync';
import type {
  MusafirOutboxItem,
  MusafirAuditLogEntry,
  MusafirProvider,
} from '../types/musafir';

const DEFAULT_ADEN_MUKALLA_TRIP_ID = 'trip_CXN8U_8F6WWL';

interface LiveTripDiagnostic {
  checkedAt: string;
  authUid: string | null;
  authIsAnonymous: boolean;
  projectId: string;
  databaseId: string;
  tripId: string;
  exists: boolean;
  isPublished?: boolean;
  publicationStatus?: string;
  archivedAt?: string;
  orphanedProvider?: boolean;
  providerId?: string;
  ownerUid?: string;
  providerOwnerUid?: string;
  version?: number;
  seatsTotal?: number;
  totalSeats?: number;
  seatsAvailable?: number;
  parcelCount?: number;
  inDeletedList?: boolean;
  localProviderExists?: boolean;
  localProviderActive?: boolean;
  verdictReasons: string[];
  isHealthyBookable: boolean;
  errorCode?: string;
  errorMessage?: string;
}

interface MusafirTestingAndMonitoringViewProps {
  outboxItems: MusafirOutboxItem[];
  auditLogs: MusafirAuditLogEntry[];
  providers: MusafirProvider[];
  onSyncNow: () => void;
  syncing: boolean;
  adminActor?: MusafirActor;
  onRecordsCleaned?: () => void | Promise<void>;
}

export function MusafirTestingAndMonitoringView({
  outboxItems,
  auditLogs,
  providers,
  onSyncNow,
  syncing,
  adminActor,
  onRecordsCleaned,
}: MusafirTestingAndMonitoringViewProps) {
  const [testResults, setTestResults] = useState<MusafirTestResult[] | null>(null);
  const [runningTests, setRunningTests] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [liveAuthInfo, setLiveAuthInfo] = useState<{
    uid: string | null;
    isAnonymous: boolean;
    projectId: string;
    databaseId: string;
  }>({
    uid: null,
    isAnonymous: false,
    projectId: 'ai-studio-a4712b0e-d5fd-4d91-bc91-bdd2110d4c0e',
    databaseId: '',
  });
  const [inspectedTripId, setInspectedTripId] = useState<string>(DEFAULT_ADEN_MUKALLA_TRIP_ID);
  const [adminDiagnostics, setAdminDiagnostics] = useState<AdminBookingFailureDiagnostic[]>([]);
  const [liveTripDiag, setLiveTripDiag] = useState<LiveTripDiagnostic | null>(null);
  const [checkingTrip, setCheckingTrip] = useState(false);
  const [retryingTarget, setRetryingTarget] = useState(false);
  const [targetRetryResult, setTargetRetryResult] = useState<SingleBookingSyncResult | null>(null);
  const [refreshedTargetOutbox, setRefreshedTargetOutbox] = useState<MusafirOutboxItem | null>(null);
  const [orphanSummary, setOrphanSummary] = useState<OrphanedMusafirSummary | null>(null);
  const [cleaningOrphans, setCleaningOrphans] = useState(false);
  const [cleanupResult, setCleanupResult] = useState<CleanupOrphanedMusafirResult | null>(null);

  const loadOrphanSummary = async () => {
    try {
      const summary = await getOrphanedMusafirSummary();
      setOrphanSummary(summary);
    } catch {
      // keep previous summary
    }
  };

  const loadAdminDiagnostics = async () => {
    try {
      const list = await getAdminBookingFailureDiagnostics();
      setAdminDiagnostics(list);
      if (list[0]?.tripId) {
        setInspectedTripId((prev) =>
          prev === DEFAULT_ADEN_MUKALLA_TRIP_ID ? list[0].tripId : prev,
        );
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadOrphanSummary();
    void loadAdminDiagnostics();
  }, [providers.length, outboxItems.length, auditLogs.length]);

  const handleCleanupOrphans = async () => {
    setCleaningOrphans(true);
    setCleanupResult(null);
    try {
      const actor: MusafirActor = adminActor ?? {
        uid: liveAuthInfo.uid || 'system_admin',
        label: 'صاحب النظام',
        isAdmin: true,
      };
      const res = await cleanupOrphanedMusafirRecords(actor);
      setCleanupResult(res);
      await loadOrphanSummary();
      if (onRecordsCleaned) {
        await onRecordsCleaned();
      }
    } catch (err) {
      setCleanupResult({
        ok: false,
        message: err instanceof Error ? err.message : 'تعذّر تنظيف السجلات اليتيمة.',
      });
    } finally {
      setCleaningOrphans(false);
    }
  };

  useEffect(() => {
    let active = true;
    void import('../../../lib/firebase')
      .then(({ auth, firebaseConfig }) => {
        if (!active) return;
        setLiveAuthInfo({
          uid: auth.currentUser?.uid ?? null,
          isAnonymous: Boolean(auth.currentUser?.isAnonymous),
          projectId: firebaseConfig.projectId,
          databaseId: firebaseConfig.firestoreDatabaseId,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const targetOutboxItem = useMemo(() => {
    if (
      refreshedTargetOutbox &&
      refreshedTargetOutbox.tripId === inspectedTripId.trim()
    ) {
      return refreshedTargetOutbox;
    }
    const cleanTripId = inspectedTripId.trim();
    const match = outboxItems.find(
      (item) =>
        item.type === 'create_booking' &&
        (item.tripId === cleanTripId || item.status !== 'synced'),
    );
    return match ?? null;
  }, [outboxItems, refreshedTargetOutbox, inspectedTripId]);

  const targetPayloadKeys = useMemo(() => {
    if (!targetOutboxItem?.payload) return [];
    return Object.keys(targetOutboxItem.payload);
  }, [targetOutboxItem]);

  const targetFinancialKeys = useMemo(() => {
    const fin = targetOutboxItem?.payload?.financials;
    if (fin && typeof fin === 'object') {
      return Object.keys(fin as Record<string, unknown>);
    }
    return [];
  }, [targetOutboxItem]);

  const handleInspectTrip = async (overrideTripId?: string) => {
    const tripIdToCheck = (overrideTripId ?? inspectedTripId).trim() || DEFAULT_ADEN_MUKALLA_TRIP_ID;
    if (overrideTripId) {
      setInspectedTripId(tripIdToCheck);
    }
    setCheckingTrip(true);
    try {
      const [{ db, auth, firebaseConfig }, firestore, deletedIds] = await Promise.all([
        import('../../../lib/firebase'),
        import('firebase/firestore'),
        getDeletedMusafirProviderIds().catch(() => [] as string[]),
      ]);
      const authUid = auth.currentUser?.uid ?? null;
      const authIsAnonymous = Boolean(auth.currentUser?.isAnonymous);
      setLiveAuthInfo({
        uid: authUid,
        isAnonymous: authIsAnonymous,
        projectId: firebaseConfig.projectId,
        databaseId: firebaseConfig.firestoreDatabaseId,
      });

      const snap = await firestore.getDocFromServer(
        firestore.doc(db, MUSAFIR_CLOUD_COLLECTIONS.trips, tripIdToCheck),
      );
      if (!snap.exists()) {
        setLiveTripDiag({
          checkedAt: new Date().toISOString(),
          authUid,
          authIsAnonymous,
          projectId: firebaseConfig.projectId,
          databaseId: firebaseConfig.firestoreDatabaseId,
          tripId: tripIdToCheck,
          exists: false,
          verdictReasons: [
            `الرحلة (${tripIdToCheck}) محذوفة أو غير موجودة في Firestore، لذلك ترفض القواعد أي إنشاء حجز مرتبط بها.`,
          ],
          isHealthyBookable: false,
        });
      } else {
        const d = snap.data() as Record<string, unknown>;
        const serverProviderId = typeof d.providerId === 'string' ? d.providerId : undefined;
        const serverOwnerUid =
          typeof d.ownerUid === 'string'
            ? d.ownerUid
            : typeof d.providerOwnerUid === 'string'
              ? d.providerOwnerUid
              : undefined;
        const isPublished = typeof d.isPublished === 'boolean' ? d.isPublished : undefined;
        const publicationStatus =
          typeof d.publicationStatus === 'string' ? d.publicationStatus : undefined;
        const archivedAt = typeof d.archivedAt === 'string' ? d.archivedAt : undefined;
        const orphanedProvider =
          typeof d.orphanedProvider === 'boolean' ? d.orphanedProvider : undefined;
        const inDeletedList = Boolean(serverProviderId && deletedIds.includes(serverProviderId));
        const matchedLocalProv = serverProviderId
          ? providers.find((p) => p.id === serverProviderId)
          : undefined;

        const verdictReasons: string[] = [];
        if (!authUid) {
          verdictReasons.push('لا توجد جلسة Firebase Auth نشطة حالياً (request.auth == null).');
        }
        if (!serverOwnerUid) {
          verdictReasons.push('حقل ownerUid مفقود على وثيقة الرحلة في Firestore.');
        }
        if (isPublished === false) {
          verdictReasons.push('الرحلة موقوفة النشر على الخادم (isPublished == false).');
        }
        if (publicationStatus && publicationStatus !== 'published') {
          verdictReasons.push(`حالة النشر على الخادم ليست منشورة (${publicationStatus}).`);
        }
        if (archivedAt) {
          verdictReasons.push(`الرحلة مؤرشفة على الخادم (archivedAt=${archivedAt}).`);
        }
        if (orphanedProvider) {
          verdictReasons.push('الرحلة موسومة كمكتب محذوف (orphanedProvider == true).');
        }
        if (inDeletedList) {
          verdictReasons.push(
            `المكتب (${serverProviderId}) مسجّل ضمن المكاتب المحذوفة (deleted_provider_ids).`,
          );
        }
        if (matchedLocalProv && matchedLocalProv.isActive === false) {
          verdictReasons.push('حساب المكتب متوقف حالياً (isActive == false).');
        }
        if (
          matchedLocalProv?.ownerUid &&
          serverOwnerUid &&
          matchedLocalProv.ownerUid.trim() !== serverOwnerUid.trim()
        ) {
          verdictReasons.push(
            `تعارض ownerUid بين المكتب المحلي (${matchedLocalProv.ownerUid}) والرحلة (${serverOwnerUid}).`,
          );
        }

        const isHealthyBookable =
          Boolean(authUid) &&
          Boolean(serverOwnerUid) &&
          isPublished !== false &&
          (!publicationStatus || publicationStatus === 'published') &&
          !archivedAt &&
          orphanedProvider !== true &&
          !inDeletedList;

        if (verdictReasons.length === 0) {
          verdictReasons.push(
            'وثيقة الرحلة والمكتب سليمة ومنشورة وتطابق شروط allow create في firestore.rules.',
          );
        }

        setLiveTripDiag({
          checkedAt: new Date().toISOString(),
          authUid,
          authIsAnonymous,
          projectId: firebaseConfig.projectId,
          databaseId: firebaseConfig.firestoreDatabaseId,
          tripId: tripIdToCheck,
          exists: true,
          isPublished,
          publicationStatus,
          archivedAt,
          orphanedProvider,
          providerId: serverProviderId,
          ownerUid: serverOwnerUid,
          providerOwnerUid:
            typeof d.providerOwnerUid === 'string' ? d.providerOwnerUid : undefined,
          version: typeof d.version === 'number' ? d.version : undefined,
          seatsTotal: typeof d.seatsTotal === 'number' ? d.seatsTotal : undefined,
          totalSeats: typeof d.totalSeats === 'number' ? d.totalSeats : undefined,
          seatsAvailable: typeof d.seatsAvailable === 'number' ? d.seatsAvailable : undefined,
          parcelCount: typeof d.parcelCount === 'number' ? d.parcelCount : undefined,
          inDeletedList,
          localProviderExists: Boolean(matchedLocalProv),
          localProviderActive: matchedLocalProv?.isActive,
          verdictReasons,
          isHealthyBookable,
        });
      }
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : 'UNKNOWN';
      const msg = err instanceof Error ? err.message : String(err);
      setLiveTripDiag({
        checkedAt: new Date().toISOString(),
        authUid: liveAuthInfo.uid,
        authIsAnonymous: liveAuthInfo.isAnonymous,
        projectId: liveAuthInfo.projectId,
        databaseId: liveAuthInfo.databaseId,
        tripId: tripIdToCheck,
        exists: false,
        verdictReasons: [`تعذّر قراءة الرحلة من الخادم (${code || 'ERROR'}): ${msg}`],
        isHealthyBookable: false,
        errorCode: code || 'ERROR',
        errorMessage: msg,
      });
    } finally {
      setCheckingTrip(false);
    }
  };

  const handleRetryTargetBooking = async () => {
    if (!targetOutboxItem) return;
    setRetryingTarget(true);
    setTargetRetryResult(null);
    try {
      const online = typeof navigator !== 'undefined' ? navigator.onLine : true;
      const result = await syncSingleBookingOutbox(
        targetOutboxItem.bookingId,
        createFirestoreMusafirAdapter(),
        { isOnline: online },
      );
      setTargetRetryResult(result);
      const freshItems = await getMusafirOutboxItems();
      const updated = freshItems.find(
        (i) =>
          i.opId === targetOutboxItem.opId ||
          i.bookingId === targetOutboxItem.bookingId,
      );
      if (updated) {
        setRefreshedTargetOutbox(updated);
      }
      await handleInspectTrip(targetOutboxItem.tripId);
      await loadAdminDiagnostics();
    } catch (err) {
      setTargetRetryResult({
        status: 'failed',
        code: 'NETWORK_UNAVAILABLE',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setRetryingTarget(false);
    }
  };

  const handleRunTests = () => {
    setRunningTests(true);
    setTimeout(() => {
      const res = runMusafirTestSuite();
      setTestResults(res);
      setRunningTests(false);
    }, 400);
  };

  const stuckOutboxCount = outboxItems.filter((i) => i.status === 'failed' || i.status === 'conflict').length;
  const inactiveProvidersCount = providers.filter((p) => p.isActive === false || resolveProviderLinkStatus(p) === 'pending_link').length;
  const errorAuditCount = auditLogs.filter((l) => l.action.includes('error') || l.summary.includes('خطأ') || l.summary.includes('رفض')).length;

  const filteredTests = testResults
    ? selectedCategory === 'all'
      ? testResults
      : testResults.filter((t) => t.category === selectedCategory)
    : [];

  const passedTestsCount = testResults ? testResults.filter((t) => t.passed).length : 0;

  return (
    <div dir="rtl" className="space-y-6">
      {/* Top Header & Version Notice */}
      <div className="rounded-2xl bg-gradient-to-r from-teal-900 via-teal-800 to-slate-900 p-5 text-white shadow-xl space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-teal-700/60 text-teal-100 text-xs font-bold">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>لوحة مراقبة وتحصين النظام (Phase 4)</span>
            </div>
            <h2 className="font-display text-lg sm:text-xl font-extrabold tracking-tight">
              فحص الجاهزية التشغيلية، اختبارات الوحدة، ومراقبة المزامنة
            </h2>
            <p className="text-xs text-teal-200/80">
              إصدار الواجهة الحالي: <strong className="font-mono text-white">{MUSAFIR_UI_VERSION}</strong> ({MUSAFIR_UI_VERSION_LABEL})
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={syncing}
              onClick={onSyncNow}
              className="min-h-[40px] px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              <span>مزامنة سحابية</span>
            </button>
          </div>
        </div>
      </div>

      {/* Operational Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500">عمليات Outbox المتعثرة</span>
            <AlertTriangle className={`w-4 h-4 ${stuckOutboxCount > 0 ? 'text-rose-600' : 'text-emerald-600'}`} />
          </div>
          <p className="font-display text-2xl font-extrabold font-mono-tabular text-slate-900 dark:text-white">
            {stuckOutboxCount}
          </p>
          <p className="text-[11px] text-slate-500">
            {stuckOutboxCount === 0 ? 'لا توجد عمليات عالقة أو متعارضة' : 'تتطلب مراجعة أو إعادة محاولة'}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500">مكاتب قيد الربط / غير نشطة</span>
            <Database className={`w-4 h-4 ${inactiveProvidersCount > 0 ? 'text-amber-600' : 'text-emerald-600'}`} />
          </div>
          <p className="font-display text-2xl font-extrabold font-mono-tabular text-slate-900 dark:text-white">
            {inactiveProvidersCount}
          </p>
          <p className="text-[11px] text-slate-500">
            مكاتب تتطلب تفعيل أو مطابقة رقم الهاتف و UID
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500">أخطاء التدقيق المسجلة</span>
            <Activity className="w-4 h-4 text-teal-600" />
          </div>
          <p className="font-display text-2xl font-extrabold font-mono-tabular text-slate-900 dark:text-white">
            {errorAuditCount}
          </p>
          <p className="text-[11px] text-slate-500">
            سجلات تفصيلية لعمليات الحجز والإلغاء والصلاحيات
          </p>
        </div>
      </div>

      {/* Admin-only Orphaned Provider Records & Outbox Cleanup */}
      <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="font-display text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <Trash2 className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>السجلات اليتيمة لمكاتب محذوفة (orphaned_provider)</span>
            </h3>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              يؤرشف الرحلات والحجوزات غير المقفلة بتسوية، ويبقي أي حجز له قيد مالي موسومًا كـ{' '}
              <span className="font-mono font-bold">orphaned_provider</span> هنا للأدمن فقط دون المساس بالدفتر المحاسبي، وينظّف عناصر Outbox العالقة.
            </p>
          </div>
          <button
            type="button"
            disabled={cleaningOrphans}
            onClick={() => {
              void handleCleanupOrphans();
            }}
            className="min-h-[40px] px-4 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:bg-slate-300 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition-colors"
          >
            {cleaningOrphans ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            <span>{cleaningOrphans ? 'جارٍ التنظيف...' : 'تنظيف السجلات اليتيمة'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3">
            <span className="text-[11px] text-slate-500 font-bold">رحلات يتيمة / غير مرتبطة</span>
            <p className="font-display text-lg font-extrabold font-mono-tabular text-slate-900 dark:text-white mt-0.5">
              {orphanSummary?.orphanedTrips.length ?? 0}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3">
            <span className="text-[11px] text-slate-500 font-bold">حجوزات orphaned_provider (محفوظة للتدقيق)</span>
            <p className="font-display text-lg font-extrabold font-mono-tabular text-slate-900 dark:text-white mt-0.5">
              {orphanSummary?.orphanedBookings.length ?? 0}
              {orphanSummary && orphanSummary.ledgerProtectedBookingsCount > 0 && (
                <span className="text-[11px] font-sans font-semibold text-teal-700 dark:text-teal-400 mr-1.5">
                  ({orphanSummary.ledgerProtectedBookingsCount} بقيد مالي)
                </span>
              )}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3">
            <span className="text-[11px] text-slate-500 font-bold">عناصر Outbox لمكاتب محذوفة</span>
            <p className="font-display text-lg font-extrabold font-mono-tabular text-slate-900 dark:text-white mt-0.5">
              {orphanSummary?.orphanedOutboxItems.length ?? 0}
            </p>
          </div>
        </div>

        {orphanSummary && orphanSummary.orphanedProviderIds.length > 0 && (
          <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400" dir="ltr">
            deleted/missing providerIds: {orphanSummary.orphanedProviderIds.join(', ')}
          </div>
        )}

        {orphanSummary && orphanSummary.orphanedBookings.length > 0 && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 max-h-52 overflow-y-auto">
            {orphanSummary.orphanedBookings.slice(0, 20).map((bk) => (
              <div key={bk.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                    {bk.referenceCode}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-mono text-[10px] font-bold">
                    {bk.providerLifecycleStatus || 'orphaned_provider'}
                  </span>
                  <span className="text-slate-600 dark:text-slate-400">
                    {bk.routeSummary}
                  </span>
                </div>
                <div className="font-mono text-[10px] text-slate-500" dir="ltr">
                  providerId: {bk.providerId || 'none'} · settlement: {bk.financials.settlementStatus}
                </div>
              </div>
            ))}
          </div>
        )}

        {cleanupResult && (
          <div
            className={`rounded-xl border px-3 py-2 text-xs font-bold space-y-1 ${
              cleanupResult.ok
                ? 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                : 'border-rose-300 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300'
            }`}
          >
            <div>{cleanupResult.message}</div>
            {cleanupResult.ok &&
              ((cleanupResult.cloudArchivedTripsCount ?? 0) > 0 ||
                (cleanupResult.cloudUpdatedBookingsCount ?? 0) > 0 ||
                (cleanupResult.cloudFailedCount ?? 0) > 0) && (
                <div className="text-[11px] font-semibold opacity-90">
                  تحديث السحابة (Firestore): أرشفة {cleanupResult.cloudArchivedTripsCount ?? 0} رحلة · تحديث{' '}
                  {cleanupResult.cloudUpdatedBookingsCount ?? 0} حجز
                  {(cleanupResult.cloudFailedCount ?? 0) > 0
                    ? ` · تعذّر تحديث ${cleanupResult.cloudFailedCount} سجل`
                    : ''}
                </div>
              )}
          </div>
        )}
      </div>

      {/* Admin-only Real Cloud Booking Failure Root-Cause Log */}
      <div className="rounded-2xl border border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="font-display text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              <span>سجل أسباب رفض الحجز السحابي (للأدمن فقط · {adminDiagnostics.length})</span>
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              يكشف السبب الحقيقي لرفض firestore.rules (هل الرحلة أو المكتب مؤرشف/محذوف، تعارض ownerUid، غياب المصادقة، أو حمولة الإنشاء).
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void loadAdminDiagnostics();
            }}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>تحديث السجل</span>
          </button>
        </div>

        {adminDiagnostics.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
            لا توجد حالات رفض حجز سحابية مسجلة حالياً في هذا المتصفح. عند تعثّر أي إرسال حجز سيُحفظ التحليل الكامل هنا تلقائياً مع إبقاء الرسالة مبسطة للراكب.
          </p>
        ) : (
          <div className="space-y-2.5 max-h-96 overflow-y-auto">
            {adminDiagnostics.map((diag) => (
              <div
                key={diag.id}
                className="rounded-xl border border-rose-200/80 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20 p-3 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-200 font-mono text-[10px] font-bold">
                      {diag.code}
                    </span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {diag.routeSummary}
                    </span>
                    <span className="font-mono-tabular text-[11px] text-slate-600 dark:text-slate-400">
                      {diag.departureDate} · {diag.departureTime}
                    </span>
                    {diag.referenceCode && (
                      <span className="font-mono text-[11px] font-bold text-teal-800 dark:text-teal-300">
                        {diag.referenceCode}
                      </span>
                    )}
                    {diag.fallbackSavedToOutbox && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 text-[10px] font-bold">
                        حُفظ محلياً في Outbox
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-slate-500" dir="ltr">
                      {diag.timestamp.slice(0, 19).replace('T', ' ')}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void handleInspectTrip(diag.tripId);
                      }}
                      className="px-2 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[10px] font-bold cursor-pointer"
                    >
                      فحص الرحلة
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="font-bold text-rose-900 dark:text-rose-200 text-[11px]">
                    الأسباب المكتشفة:
                  </div>
                  <ul className="list-disc list-inside space-y-0.5 text-[11px] text-rose-800 dark:text-rose-300">
                    {diag.reasons.map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 font-mono text-[10px] text-slate-600 dark:text-slate-300 bg-white/70 dark:bg-slate-900/60 rounded-lg p-2 border border-slate-200/70 dark:border-slate-800" dir="ltr">
                  <div>
                    tripId: <strong>{diag.tripId}</strong> · providerId:{' '}
                    <strong>{diag.providerId || 'none'}</strong>
                  </div>
                  <div>
                    authUid: <strong>{diag.authUid || 'null'}</strong>
                    {diag.authUid ? ` (${diag.authIsAnonymous ? 'anon' : 'auth'})` : ''} · ownerUid:{' '}
                    <strong>{diag.providerOwnerUid || 'none'}</strong>
                  </div>
                  {diag.tripServerState && (
                    <div className="md:col-span-2">
                      serverTrip: exists={String(diag.tripServerState.exists)} · pub=
                      {String(diag.tripServerState.isPublished ?? 'unset')} · pubStatus=
                      {diag.tripServerState.publicationStatus ?? 'unset'} · archivedAt=
                      {diag.tripServerState.archivedAt ?? 'none'} · orphaned=
                      {String(diag.tripServerState.orphanedProvider ?? false)} · ver=
                      {String(diag.tripServerState.version ?? 'unset')}
                    </div>
                  )}
                  {diag.providerState && (
                    <div className="md:col-span-2">
                      providerState: inDeletedList={String(diag.providerState.inDeletedList)} ·
                      existsLocally={String(diag.providerState.existsLocally)} · isActive=
                      {String(diag.providerState.isActive ?? 'unset')} · linkStatus=
                      {diag.providerState.linkStatus ?? 'unset'}
                    </div>
                  )}
                  {diag.payloadSnapshot && (
                    <div className="md:col-span-2 break-words">
                      payload: settlement={diag.payloadSnapshot.settlementStatus} · payment=
                      {diag.payloadSnapshot.paymentStatus} · collectedBy=
                      {diag.payloadSnapshot.collectedBy} · docs=[
                      {(diag.payloadSnapshot.documentsKeys ?? []).join(',')}]
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live Firestore Trip & Provider Inspector (Admin Only) */}
      <div className="rounded-2xl border border-teal-200 dark:border-teal-900 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <span>فاحص وثيقة الرحلة والمكتب على Firestore (Admin Only)</span>
          </h3>
          <span className="font-mono text-[11px] text-teal-700 dark:text-teal-300 font-bold" dir="ltr">
            projectId: {liveAuthInfo.projectId}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            dir="ltr"
            value={inspectedTripId}
            onChange={(e) => setInspectedTripId(e.target.value)}
            placeholder="أدخل tripId للفحص (مثل trip_CXN8U_8F6WWL)"
            className="flex-1 min-w-[220px] min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-mono text-slate-900 dark:text-white"
          />
          <button
            type="button"
            disabled={checkingTrip}
            onClick={() => {
              void handleInspectTrip();
            }}
            className="min-h-[38px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Search className={`w-3.5 h-3.5 ${checkingTrip ? 'animate-pulse' : ''}`} />
            <span>{checkingTrip ? 'جارٍ الفحص...' : 'فحص الوثيقة الآن'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void handleInspectTrip(DEFAULT_ADEN_MUKALLA_TRIP_ID);
            }}
            className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-mono font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            عدن←المكلا ({DEFAULT_ADEN_MUKALLA_TRIP_ID})
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
          {/* Auth & Project Identifiers */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3 space-y-1.5 font-mono" dir="ltr">
            <div className="text-slate-500 text-[11px] font-sans font-bold" dir="rtl">
              جلسة Firebase Auth ومعرّفات الهدف:
            </div>
            <div>
              auth.uid:{' '}
              <strong className={liveAuthInfo.uid ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}>
                {liveAuthInfo.uid || 'null (غير موثّق)'}
              </strong>
              {liveAuthInfo.uid && (
                <span className="text-slate-500"> ({liveAuthInfo.isAnonymous ? 'anonymous' : 'authenticated'})</span>
              )}
            </div>
            <div>projectId: <strong className="text-slate-900 dark:text-white">{liveAuthInfo.projectId}</strong></div>
            {liveAuthInfo.databaseId && (
              <div>databaseId: <strong className="text-slate-900 dark:text-white">{liveAuthInfo.databaseId}</strong></div>
            )}
            <div>inspectedTripId: <strong className="text-slate-900 dark:text-white">{inspectedTripId}</strong></div>
          </div>

          {/* Live Firestore Trip Read Result */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3 space-y-1.5">
            <div className="text-slate-500 text-[11px] font-bold">
              نتيجة قراءة وثيقة الرحلة والمكتب من الخادم:
            </div>
            {liveTripDiag ? (
              <div className="space-y-1.5">
                <div className="font-mono text-[11px] space-y-1" dir="ltr">
                  {liveTripDiag.errorCode ? (
                    <div className="text-rose-700 dark:text-rose-400 font-bold break-all">
                      Error ({liveTripDiag.errorCode}): {liveTripDiag.errorMessage}
                    </div>
                  ) : !liveTripDiag.exists ? (
                    <div className="text-amber-700 dark:text-amber-400 font-bold">
                      Document not found: musafirTrips/{liveTripDiag.tripId}
                    </div>
                  ) : (
                    <>
                      <div className="text-emerald-700 dark:text-emerald-400 font-bold">
                        ✓ exists (v{liveTripDiag.version ?? '?'})
                      </div>
                      <div>
                        providerId: <strong>{liveTripDiag.providerId ?? 'missing'}</strong> ·
                        ownerUid: <strong>{liveTripDiag.ownerUid ?? 'missing'}</strong>
                      </div>
                      <div>
                        isPublished: <strong>{String(liveTripDiag.isPublished ?? 'unset')}</strong> ·
                        publicationStatus: <strong>{liveTripDiag.publicationStatus ?? 'unset'}</strong> ·
                        archivedAt: <strong>{liveTripDiag.archivedAt ?? 'none'}</strong>
                      </div>
                      <div>
                        orphanedProvider: <strong>{String(liveTripDiag.orphanedProvider ?? false)}</strong> ·
                        inDeletedList: <strong>{String(liveTripDiag.inDeletedList ?? false)}</strong> ·
                        localActive: <strong>{String(liveTripDiag.localProviderActive ?? 'unknown')}</strong>
                      </div>
                      <div>
                        seats: available={liveTripDiag.seatsAvailable ?? '?'} / seatsTotal={liveTripDiag.seatsTotal ?? 'missing'} / totalSeats={liveTripDiag.totalSeats ?? 'missing'}
                      </div>
                    </>
                  )}
                </div>
                <ul
                  className={`list-disc list-inside text-[11px] font-bold space-y-0.5 ${
                    liveTripDiag.isHealthyBookable
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {liveTripDiag.verdictReasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                اضغط «فحص الوثيقة الآن» لقراءة <span className="font-mono">musafirTrips/{inspectedTripId}</span> مباشرة من الخادم والتحقق من الأرشفة والحذف وتطابق ownerUid.
              </p>
            )}
          </div>
        </div>

        {/* Outbox Item Details for Inspected Trip / Pending Queue */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-800 dark:text-slate-200">
                أقرب عنصر Outbox للرحلة <span className="font-mono">{inspectedTripId}</span>:
              </span>
              {targetOutboxItem ? (
                <span
                  className={`px-2 py-0.5 rounded-md font-mono text-[11px] font-bold ${
                    targetOutboxItem.status === 'synced'
                      ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                      : targetOutboxItem.status === 'failed' || targetOutboxItem.status === 'conflict'
                        ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300'
                        : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {targetOutboxItem.status} (محاولات: {targetOutboxItem.attempts})
                </span>
              ) : (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  لا يوجد حجز غير مزامَن لهذه الرحلة في Outbox حالياً
                </span>
              )}
            </div>

            {targetOutboxItem && targetOutboxItem.status !== 'synced' && (
              <button
                type="button"
                disabled={retryingTarget}
                onClick={() => {
                  void handleRetryTargetBooking();
                }}
                className="min-h-[36px] px-3 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retryingTarget ? 'animate-spin' : ''}`} />
                <span>{retryingTarget ? 'جارٍ إعادة الإرسال...' : 'إعادة المحاولة الآن'}</span>
              </button>
            )}
          </div>

          {targetOutboxItem && (
            <div className="space-y-1.5 font-mono text-[10px] text-slate-600 dark:text-slate-300" dir="ltr">
              <div>
                bookingId: <strong>{targetOutboxItem.bookingId}</strong> · idempotencyKey:{' '}
                <strong>{targetOutboxItem.idempotencyKey}</strong>
              </div>
              {targetPayloadKeys.length > 0 && (
                <div className="break-words">
                  payload keys ({targetPayloadKeys.length}): {targetPayloadKeys.join(', ')}
                </div>
              )}
              {targetFinancialKeys.length > 0 && (
                <div className="break-words">
                  financials keys ({targetFinancialKeys.length}): {targetFinancialKeys.join(', ')}
                </div>
              )}
              {targetOutboxItem.conflictCode && (
                <div className="text-rose-700 dark:text-rose-400 font-bold">
                  conflictCode: {targetOutboxItem.conflictCode}
                </div>
              )}
              {targetOutboxItem.lastError && (
                <div className="text-rose-700 dark:text-rose-300 font-sans text-[11px]" dir="rtl">
                  آخر خطأ مسجّل: {targetOutboxItem.lastError}
                </div>
              )}
            </div>
          )}

          {targetRetryResult && (
            <div
              className={`rounded-lg border px-3 py-2 text-[11px] font-bold ${
                targetRetryResult.status === 'synced'
                  ? 'border-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                  : targetRetryResult.status === 'pending'
                    ? 'border-amber-300 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                    : 'border-rose-300 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300'
              }`}
            >
              النتيجة:{' '}
              {targetRetryResult.status === 'synced'
                ? 'نجح'
                : targetRetryResult.status === 'pending'
                  ? 'بقي في الطابور'
                  : 'فشل مؤقت / تعارض'}{' '}
              {targetRetryResult.code ? `(${targetRetryResult.code})` : ''} — {targetRetryResult.message}
            </div>
          )}

          <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-bold">
            ✓ تظهر تفاصيل الرفض التقنية هنا للأدمن فقط بينما يبقى خطأ الراكب مقفلاً بتفسير مبسّط مع حفظ الطلب محلياً عند تعذّر الإرسال السحابي مؤقتاً.
          </p>
        </div>
      </div>

      {/* Detailed Outbox Diagnostics for Stuck/Failed/Conflict/Pending Operations */}
      {(() => {
        const activeOutbox = outboxItems.filter((i) => i.status !== 'synced');
        if (activeOutbox.length === 0) return null;
        return (
          <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <span>تشخيص عمليات Outbox غير المزامَنة ({activeOutbox.length})</span>
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                يعرض سبب التعثّر الدقيق ومعرّفات الربط (tripId / providerId / ownerUid)
              </span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-100 dark:border-slate-800">
              {activeOutbox.slice(0, 20).map((item) => {
                const pId = String(item.payload?.providerId ?? '').trim();
                const ownerUid = String(item.payload?.providerOwnerUid ?? '').trim();
                return (
                  <div key={item.opId} className="p-3 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                          {item.bookingId || item.opId}
                        </span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono-tabular text-[11px] text-slate-600 dark:text-slate-400">
                          {item.type}
                        </span>
                        {item.conflictCode && (
                          <span className="px-2 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 font-mono text-[10px] font-bold">
                            {item.conflictCode}
                          </span>
                        )}
                      </div>
                      <span
                        className={`font-bold text-[11px] ${
                          item.status === 'conflict' || item.status === 'failed'
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {item.status} (محاولات: {item.attempts})
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10px] text-slate-500 dark:text-slate-400" dir="ltr">
                      <span>key: {item.idempotencyKey}</span>
                      <span>tripId: {item.tripId}</span>
                      {pId && <span>providerId: {pId}</span>}
                      {ownerUid && <span>ownerUid: {ownerUid}</span>}
                    </div>
                    {item.lastError && (
                      <p className="text-rose-700 dark:text-rose-300 leading-relaxed">
                        {item.lastError}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Automated Unit & Integration Tests Section */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <FileCheck2 className="w-5 h-5 text-teal-700 dark:text-teal-400" />
              <span>اختبارات الوحدة والتكامل (Unit & Integration Test Suite)</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              يغطي الحسابات المالية (العمولة والنسبة)، دفتر الحسابات والقيد المزدوج، الاسترجاع، وقفل الفترات وعدم التكرار.
            </p>
          </div>

          <button
            type="button"
            disabled={runningTests}
            onClick={handleRunTests}
            className="min-h-[44px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-all"
          >
            {runningTests ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <Play className="w-4 h-4 fill-current" />
            )}
            <span>{runningTests ? 'جارٍ تشغيل الاختبارات...' : 'تشغيل مجموعة الاختبارات الآن'}</span>
          </button>
        </div>

        {testResults && (
          <div className="space-y-4 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold">
                <span className="text-slate-700 dark:text-slate-300">
                  النتيجة الإجمالية: <strong className="font-mono-tabular text-emerald-700 dark:text-emerald-400">{passedTestsCount}</strong> من <strong className="font-mono-tabular">{testResults.length}</strong> اختبارات ناجحة بنجاح تام.
                </span>
              </div>

              {/* Category Filter */}
              <div className="flex flex-wrap items-center gap-1">
                {['all', 'commission', 'ledger', 'idempotency', 'permissions', 'hardening'].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                      selectedCategory === cat
                        ? 'bg-teal-700 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                    }`}
                  >
                    {cat === 'all'
                      ? 'الكل'
                      : cat === 'commission'
                        ? 'العمولات'
                        : cat === 'ledger'
                          ? 'دفتر الحسابات'
                          : cat === 'idempotency'
                            ? 'عدم التكرار'
                            : cat === 'permissions'
                              ? 'الصلاحيات'
                              : 'التحصين'}
                  </button>
                ))}
              </div>
            </div>

            {/* Test Results List */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-100 dark:border-slate-800">
              {filteredTests.map((test, index) => (
                <div key={index} className="p-3 flex items-start gap-3 text-xs">
                  {test.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-0.5 flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {test.name}
                      </span>
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                        {test.category}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                      {test.message}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Production Readiness & Monitoring Guidelines */}
      <div className="rounded-2xl border border-teal-200 dark:border-teal-900/50 bg-teal-50/50 dark:bg-teal-950/20 p-5 space-y-2 text-xs text-teal-900 dark:text-teal-200">
        <h4 className="font-display font-bold text-sm flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          <span>توصيات المراقبة والجاهزية الإنتاجية (48–72 ساعة القادمة)</span>
        </h4>
        <ul className="list-disc list-inside space-y-1 text-teal-800 dark:text-teal-300 leading-relaxed">
          <li><strong>المزامنة التلقائية (Outbox Sync):</strong> مراقبة استقرار الاتصال السحابي وتجنب تعارض المعرّفات عبر `idempotencyKey`.</li>
          <li><strong>عزل صلاحيات المكاتب:</strong> التحقق من مطابقة `providerOwnerUid` في كل عملية تعديل رحلة أو استعراض لوحة المزوّد.</li>
          <li><strong>دفتر الحسابات والعملات:</strong> التأكد من عدم خلط العملات (YER و SAR) ومنع التعديل على الفترات المقفلة.</li>
          <li><strong>توثيق الهوية الإلزامي:</strong> التأكد من رفع المستندات المطلوبة (هوية/جواز) في نافذة الحجز قبل اعتماد المقاعد.</li>
        </ul>
      </div>
    </div>
  );
}
