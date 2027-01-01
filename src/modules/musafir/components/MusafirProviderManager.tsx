import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  Bus,
  Car,
  CloudUpload,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  Link2,
  Lock,
  Plus,
  Power,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { getCityNameAr, isSeedMusafirTripId, MUSAFIR_CITIES } from '../data/mockMusafirData';
import {
  doesBookingBelongToProvider,
  doesTripBelongToProvider,
  isLinkedProviderOwnerUid,
  isRealFirebaseProviderMode,
  lookupExistingMusafirAccount,
  normalizeMusafirPhone,
  resolveProviderLinkStatus,
  tryMusafirPhoneToAuthEmail,
  validateInitialProviderPassword,
} from '../storage/musafirAuth';
import {
  deleteMusafirProvider,
  retryUploadMusafirTrip,
  saveMusafirProvider,
  toggleMusafirProviderStatus,
  type MusafirActor,
} from '../storage/musafirDb';
import {
  COLLECTED_BY_LABELS,
  COMMISSION_MODE_LABELS,
  CURRENCY_LABELS,
  PROVIDER_TYPE_LABELS,
  VEHICLE_CATEGORY_LABELS,
  VERIFICATION_STATUS_LABELS,
  type CollectedBy,
  type CommissionMode,
  type CurrencyCode,
  type MusafirBooking,
  type MusafirCityId,
  type MusafirCreateProviderInput,
  type MusafirLedgerEntry,
  type MusafirProvider,
  type MusafirTrip,
  type ProviderType,
  type VehicleCategory,
  type VerificationStatus,
} from '../types/musafir';
import {
  deriveLegacyCommissionRate,
  formatCommissionRuleLabel,
  resolveCommissionSpec,
} from '../utils/musafirFinance';
import { resolveMusafirPermissions } from '../utils/musafirPermissions';
import { MusafirCreateTripModal } from './MusafirCreateTripModal';
import { MusafirLedgerView } from './MusafirLedgerView';

interface MusafirProviderManagerProps {
  providers: MusafirProvider[];
  trips: MusafirTrip[];
  bookings: MusafirBooking[];
  ledgerEntries?: MusafirLedgerEntry[];
  actor: MusafirActor;
  adminChecking?: boolean;
  onRefresh: () => Promise<void> | void;
  onOpenProviderOrders: (providerId: string) => void;
  onNotify: (msg: string, tone?: 'info' | 'error' | 'warning') => void;
}

const DEFAULT_FORM: MusafirCreateProviderInput = {
  username: '',
  ownerUid: '',
  authEmail: '',
  authLinkMode: 'firebase_auth',
  isActive: true,
  name: '',
  providerType: 'agency',
  verificationStatus: 'verified',
  phone: '',
  branchCityId: 'aden',
  officeAddress: '',
  stationLabel: '',
  vehicleCategory: 'coach_bus',
  seatCapacity: 24,
  allowFullCharter: false,
  supportsParcels: true,
  supportsSeatSharing: true,
  supportsPrivateRide: false,
  commissionRate: 0.08,
  commissionMode: 'percentage',
  commissionValue: 8,
  commissionCurrency: 'YER',
  defaultCollectedBy: 'office',
  notes: '',
};

const PERSONAL_BUS_CATEGORIES: VehicleCategory[] = ['minibus_coaster', 'coach_bus', 'van_hiace'];
const PRIVATE_CAR_CATEGORIES: VehicleCategory[] = ['sedan', 'suv_4wd'];

function getProviderIcon(type: ProviderType) {
  if (type === 'personal_bus') return Bus;
  if (type === 'private_car') return Car;
  return Building2;
}

export function MusafirProviderManager({
  providers,
  trips,
  bookings,
  ledgerEntries = [],
  actor,
  adminChecking = false,
  onRefresh,
  onOpenProviderOrders,
  onNotify,
}: MusafirProviderManagerProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | 'agency' | 'personal_bus' | 'private_car'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<MusafirCreateProviderInput>(DEFAULT_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<MusafirProvider | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupNotice, setLookupNotice] = useState<{
    tone: 'ok' | 'warn' | 'err';
    text: string;
  } | null>(null);

  // Transient only (never persisted in Firestore, IndexedDB, or Outbox)
  const [initialPassword, setInitialPassword] = useState('');
  const [showInitialPassword, setShowInitialPassword] = useState(false);

  const [createTripProvider, setCreateTripProvider] = useState<MusafirProvider | null>(null);
  const [ledgerProvider, setLedgerProvider] = useState<MusafirProvider | null>(null);
  const [retryingTripId, setRetryingTripId] = useState<string | null>(null);

  const managerPermissions = useMemo(
    () => resolveMusafirPermissions({ actor }),
    [actor],
  );
  const isAdmin = managerPermissions.canManageProviders;

  const failedCloudTrips = useMemo(() => {
    const provMap = new Map(providers.map((p) => [p.id.trim(), p]));
    return trips.filter((t) => {
      if (isSeedMusafirTripId(t.id) || t.dataSource === 'sandbox') return false;
      if (t.cloudSyncStatus === 'failed') return true;
      const prov = provMap.get(t.providerId.trim());
      if (prov && isRealFirebaseProviderMode(prov.authLinkMode)) {
        const tripOwner = (t.providerOwnerUid || t.provider?.ownerUid || '').trim();
        if (!isLinkedProviderOwnerUid(tripOwner) || tripOwner !== prov.ownerUid.trim()) {
          return true;
        }
      }
      return false;
    });
  }, [trips, providers]);

  const counts = useMemo(() => {
    const active = providers.filter((p) => p.isActive).length;
    const suspended = providers.length - active;
    const verified = providers.filter((p) => p.verificationStatus === 'verified').length;
    return { total: providers.length, active, suspended, verified };
  }, [providers]);

  const filteredProviders = useMemo(() => {
    if (typeFilter === 'all') return providers;
    if (typeFilter === 'agency') {
      return providers.filter(
        (p) => p.providerType === 'agency' || p.providerType === 'hybrid_fleet',
      );
    }
    return providers.filter((p) => p.providerType === typeFilter);
  }, [providers, typeFilter]);

  const openCreateModal = (initialType: ProviderType = 'agency') => {
    if (!isAdmin) {
      onNotify('إضافة المزوّدين متاحة للمسؤول (admin) فقط.');
      return;
    }
    setEditingId(null);
    setFormError(null);
    setLookupQuery('');
    setLookupNotice(null);
    setInitialPassword('');
    setShowInitialPassword(false);
    setForm({
      ...DEFAULT_FORM,
      providerType: initialType,
      linkStatus: 'pending_link',
      isActive: true,
      vehicleCategory:
        initialType === 'private_car'
          ? 'suv_4wd'
          : initialType === 'personal_bus'
            ? 'minibus_coaster'
            : 'coach_bus',
      seatCapacity: initialType === 'private_car' ? 4 : initialType === 'personal_bus' ? 12 : 24,
      allowFullCharter: initialType !== 'agency',
      supportsSeatSharing: initialType === 'private_car',
      supportsPrivateRide: initialType === 'private_car',
      defaultCollectedBy: initialType === 'agency' ? 'office' : 'driver',
      commissionRate: initialType === 'agency' ? 0.08 : initialType === 'personal_bus' ? 0.06 : 0.05,
      commissionMode: 'percentage',
      commissionValue: initialType === 'agency' ? 8 : initialType === 'personal_bus' ? 6 : 5,
      commissionCurrency: 'YER',
    });
    setModalOpen(true);
  };

  const openEditModal = (prov: MusafirProvider) => {
    if (!isAdmin) {
      onNotify('تعديل بيانات المزوّدين متاح للمسؤول (admin) فقط.');
      return;
    }
    const effectiveLink = resolveProviderLinkStatus(prov);
    const resolvedSpec = resolveCommissionSpec(prov, prov.commissionCurrency ?? 'YER');
    setEditingId(prov.id);
    setFormError(null);
    setLookupQuery(prov.phone || prov.authEmail || '');
    setLookupNotice(null);
    setInitialPassword('');
    setShowInitialPassword(false);
    setForm({
      id: prov.id,
      ownerUid: effectiveLink === 'pending_link' ? '' : prov.ownerUid,
      username: prov.username,
      authEmail: prov.authEmail ?? '',
      authLinkMode: 'firebase_auth',
      linkStatus: effectiveLink,
      linkedAt: prov.linkedAt,
      isActive: effectiveLink === 'pending_link' ? false : prov.isActive,
      name: prov.name,
      providerType: prov.providerType,
      verificationStatus: prov.verificationStatus,
      phone: prov.phone,
      branchCityId: prov.branchCityId,
      officeAddress: prov.officeAddress ?? '',
      stationLabel: prov.stationLabel ?? '',
      vehicleCategory: prov.vehicleCategory ?? 'coach_bus',
      seatCapacity: prov.seatCapacity ?? (prov.providerType === 'private_car' ? 4 : 12),
      allowFullCharter: prov.allowFullCharter ?? false,
      supportsParcels: prov.supportsParcels ?? true,
      supportsSeatSharing: prov.supportsSeatSharing ?? true,
      supportsPrivateRide: prov.supportsPrivateRide ?? false,
      commissionRate: prov.commissionRate,
      commissionMode: resolvedSpec.mode,
      commissionValue: resolvedSpec.value,
      commissionCurrency: resolvedSpec.currency,
      defaultCollectedBy: prov.defaultCollectedBy,
      notes: prov.notes ?? '',
    });
    setModalOpen(true);
  };

  const isFormFirebaseMode = isRealFirebaseProviderMode(form.authLinkMode);
  const isFormAccountLinked =
    isFormFirebaseMode && isLinkedProviderOwnerUid(form.ownerUid) && form.linkStatus !== 'pending_link';
  const isFormPendingLink = isFormFirebaseMode && !isFormAccountLinked;
  const normalizedPhonePreview = form.phone.trim() ? normalizeMusafirPhone(form.phone) : '';
  const derivedPhoneEmailPreview = form.phone.trim()
    ? tryMusafirPhoneToAuthEmail(form.phone)
    : null;
  const customEmailTrimmed = form.authEmail?.trim().toLowerCase() ?? '';
  const isValidSecretEntered =
    initialPassword.length > 0 && validateInitialProviderPassword(initialPassword).ok;
  const canProvisionWithSecret =
    isFormPendingLink &&
    isValidSecretEntered &&
    Boolean(customEmailTrimmed || derivedPhoneEmailPreview);
  const isActivationLocked =
    isFormFirebaseMode && !isFormAccountLinked && !canProvisionWithSecret;

  const handleQuickAccountLookup = async () => {
    if (!isAdmin) return;
    const q = (lookupQuery || form.authEmail || form.phone || '').trim();
    if (!q) {
      setLookupNotice({
        tone: 'warn',
        text: 'أدخل البريد الإلكتروني أو رقم الهاتف أولاً للبحث والمطابقة.',
      });
      return;
    }
    setLookupBusy(true);
    setLookupNotice(null);
    try {
      const res = await lookupExistingMusafirAccount(q);
      if (!res.ok) {
        setLookupNotice({
          tone: res.unavailable ? 'warn' : 'err',
          text: res.message,
        });
        return;
      }
      if (res.match) {
        setForm((prev) => ({
          ...prev,
          ownerUid: res.match!.uid,
          authEmail: res.match!.email || prev.authEmail || '',
          phone: prev.phone || res.match!.phone || '',
          name: prev.name || res.match!.displayName || '',
          authLinkMode: 'firebase_auth',
          linkStatus: 'linked',
          isActive: true,
        }));
        setLookupNotice({
          tone: 'ok',
          text: `${res.message} تم تثبيت ownerUid للقراءة فقط.`,
        });
      } else {
        setForm((prev) => ({
          ...prev,
          ownerUid: '',
          linkStatus: 'pending_link',
          isActive: false,
        }));
        setLookupNotice({ tone: 'warn', text: res.message });
      }
    } finally {
      setLookupBusy(false);
    }
  };

  const handleClearAccountMatch = () => {
    setForm((prev) => ({
      ...prev,
      ownerUid: '',
      linkStatus: 'pending_link',
      isActive: false,
    }));
    setLookupNotice({
      tone: 'warn',
      text: 'تم فك المطابقة — سيُحفظ المزوّد بحالة بانتظار الربط (pending_link) حتى اكتمال الربط.',
    });
  };

  const handleTypeChange = (nextType: ProviderType) => {
    setForm((prev) => ({
      ...prev,
      providerType: nextType,
      vehicleCategory:
        nextType === 'private_car'
          ? 'suv_4wd'
          : nextType === 'personal_bus'
            ? 'minibus_coaster'
            : prev.vehicleCategory,
      seatCapacity:
        nextType === 'private_car' ? 4 : nextType === 'personal_bus' ? 12 : prev.seatCapacity ?? 24,
      defaultCollectedBy: nextType === 'agency' ? 'office' : 'driver',
      allowFullCharter: nextType === 'agency' ? prev.allowFullCharter : true,
    }));
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAdmin) {
      setFormError('إضافة المزوّدين وتعديل حساباتهم تتم عبر المسؤول (admin) فقط.');
      return;
    }
    setFormError(null);
    const shouldSendInitialPassword = isFormPendingLink && initialPassword.length > 0;

    if (shouldSendInitialPassword) {
      const pwCheck = validateInitialProviderPassword(initialPassword);
      if (!pwCheck.ok) {
        setFormError(pwCheck.message);
        return;
      }
      if (!customEmailTrimmed && !derivedPhoneEmailPreview) {
        setFormError('يرجى إدخال رقم هاتف صحيح (7 إلى 15 رقماً) لاعتماده مع كلمة/رقم السر في الدخول.');
        return;
      }
    }

    setSaving(true);
    try {
      const res = await saveMusafirProvider(
        {
          ...form,
          id: editingId ?? undefined,
          isActive: isActivationLocked ? false : form.isActive,
          commissionRate: Number(form.commissionRate) || 0,
          seatCapacity: Number(form.seatCapacity) || undefined,
        },
        actor,
        shouldSendInitialPassword ? { initialPassword } : undefined,
      );
      setInitialPassword('');
      setShowInitialPassword(false);
      if (!res.ok) {
        setFormError(res.message);
        await onRefresh();
        return;
      }
      onNotify(res.message);
      setModalOpen(false);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (prov: MusafirProvider) => {
    if (!isAdmin) {
      onNotify('تغيير حالة المزوّدين متاح للمسؤول (admin) فقط.');
      return;
    }
    const res = await toggleMusafirProviderStatus(prov.id, !prov.isActive, actor);
    onNotify(res.message);
    await onRefresh();
  };

  const openDeleteModal = (prov: MusafirProvider) => {
    if (!isAdmin) return;
    setDeleteTarget(prov);
    setDeleteReason('');
    setDeleteError(null);
  };

  const closeDeleteModal = () => {
    if (deleting) return;
    setDeleteTarget(null);
    setDeleteReason('');
    setDeleteError(null);
  };

  const deleteContext = useMemo(() => {
    if (!deleteTarget) return null;
    const isSandbox = !isRealFirebaseProviderMode(deleteTarget.authLinkMode);
    const linkedTrips = trips.filter((t) => doesTripBelongToProvider(t, deleteTarget));
    const linkedTripIds = new Set(linkedTrips.map((t) => t.id));
    const sandboxTripsCount = linkedTrips.filter(
      (t) => isSeedMusafirTripId(t.id) || t.dataSource === 'sandbox',
    ).length;
    const realTripsCount = linkedTrips.length - sandboxTripsCount;
    const activeBookingsCount = bookings.filter(
      (b) =>
        doesBookingBelongToProvider(b, deleteTarget, linkedTripIds) &&
        b.status !== 'cancelled' &&
        b.status !== 'rejected',
    ).length;
    const requiresReason = !isSandbox && (linkedTrips.length > 0 || activeBookingsCount > 0);
    return {
      isSandbox,
      totalTripsCount: linkedTrips.length,
      sandboxTripsCount,
      realTripsCount,
      activeBookingsCount,
      requiresReason,
    };
  }, [deleteTarget, trips, bookings]);

  const handleConfirmDelete = async () => {
    if (!deleteTarget || !deleteContext || !isAdmin) return;
    setDeleteError(null);
    if (deleteContext.requiresReason && !deleteReason.trim()) {
      setDeleteError('يرجى إدخال سبب إداري واضح لحذف مزوّد فعلي لديه رحلات أو طلبات مرتبطة.');
      return;
    }
    setDeleting(true);
    try {
      const res = await deleteMusafirProvider(deleteTarget.id, actor, {
        force: deleteContext.requiresReason,
        reason: deleteReason.trim() || undefined,
      });
      if (!res.ok) {
        setDeleteError(res.message);
        return;
      }
      onNotify(res.message);
      setDeleteTarget(null);
      setDeleteReason('');
      await onRefresh();
    } finally {
      setDeleting(false);
    }
  };

  const handleSuspendInsteadOfDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    setDeleteReason('');
    setDeleteError(null);
    if (target.isActive) {
      await handleToggleActive(target);
    } else {
      onNotify(`حساب «${target.name}» موقوف بالفعل ومحفوظ في السجل المحاسبي.`);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Summary */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-display text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
            إدارة المزوّدين وحساباتهم المعزولة
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-mono-tabular font-semibold text-slate-800 dark:text-slate-200">
              إجمالي: {counts.total}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
              نشط: {counts.active}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-rose-700 dark:text-rose-400 font-semibold">
              موقوف: {counts.suspended}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-teal-800 dark:text-teal-300 font-semibold">
              موثّق: {counts.verified}
            </span>
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openCreateModal('agency')}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة مزوّد جديد وربط حسابه</span>
            </button>
          </div>
        )}
      </div>

      {isAdmin && failedCloudTrips.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/45 px-4 py-3 text-xs text-rose-900 dark:text-rose-200 space-y-2.5"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-extrabold">
                تنبيه للمسؤول: تعذّر رفع {failedCloudTrips.length} رحلة إلى السحابة أو وُجد عدم تطابق في providerOwnerUid
              </p>
              <p className="text-[11px] text-rose-800 dark:text-rose-300">
                الرحلات التالية محفوظة محلياً بحالة فشل ولن تظهر على أجهزة المسافرين الأخرى حتى يكتمل رفعها ومطابقة معرّف المالك:
              </p>
            </div>
          </div>
          <div className="space-y-1.5 pr-6">
            {failedCloudTrips.map((ft) => (
              <div
                key={ft.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 dark:border-rose-900 bg-white/80 dark:bg-slate-900/80 px-3 py-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-bold text-slate-900 dark:text-white">
                    {ft.provider.name} — {getCityNameAr(ft.originCityId)} ← {getCityNameAr(ft.destinationCityId)} ({ft.departureDate})
                  </div>
                  <div className="text-[11px] text-rose-800 dark:text-rose-300">
                    {ft.cloudSyncError || 'عدم تطابق providerOwnerUid أو فشل المزامنة السحابية.'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={retryingTripId === ft.id}
                  onClick={async () => {
                    setRetryingTripId(ft.id);
                    try {
                      const retryRes = await retryUploadMusafirTrip(ft.id, actor);
                      onNotify(
                        retryRes.message,
                        retryRes.ok && retryRes.cloudSynced ? 'info' : 'error',
                      );
                      await onRefresh();
                    } finally {
                      setRetryingTripId(null);
                    }
                  }}
                  className="min-h-[34px] px-3 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  <span>{retryingTripId === ft.id ? 'جارٍ الرفع...' : 'إعادة الرفع للسحابة'}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {!isAdmin && adminChecking && (
        <div
          role="status"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 px-4 py-3 text-xs font-semibold text-slate-600 dark:text-slate-300"
        >
          جارٍ التحقق من صلاحية المسؤول...
        </div>
      )}

      {!isAdmin && !adminChecking && (
        <div
          role="status"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 px-4 py-3 flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300"
        >
          <Lock className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-bold text-slate-900 dark:text-white">
              إضافة المزوّدين وتعديل حساباتهم تتم عبر المسؤول (Admin) فقط
            </p>
            <p className="text-slate-600 dark:text-slate-400">
              حسابك الحالي للعرض والتصفّح فقط. يمكنك متابعة الحجز عبر تبويب «عرض الرحلات والحجز» أو تسجيل دخولك عبر «دخول المزوّدين».
            </p>
          </div>
        </div>
      )}

      {/* Type Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="تصفية نوع المزوّدين">
        {(
          [
            { id: 'all', label: `الكل (${providers.length})` },
            { id: 'agency', label: 'مكاتب السفريات' },
            { id: 'personal_bus', label: 'الباصات الشخصية' },
            { id: 'private_car', label: 'المركبات الخاصة' },
          ] as const
        ).map((tab) => {
          const active = typeFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTypeFilter(tab.id)}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                active
                  ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-teal-400'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Providers List */}
      {filteredProviders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
          <Building2 className="w-8 h-8 mx-auto text-slate-400" />
          <p className="text-sm font-bold text-slate-900 dark:text-white">
            {providers.length === 0
              ? 'لا يوجد مزوّدون مسجّلون حالياً'
              : 'لا يوجد مزوّدون ضمن هذا التصنيف'}
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            {providers.length === 0
              ? isAdmin
                ? 'أضف مزوّداً فعلياً واربِط حسابه برقم الهاتف وكلمة السر أو رقم السر للبدء في استقبال الرحلات والطلبات.'
                : 'لا توجد حسابات مزوّدين متاحة حالياً. إضافة المزوّدين تتم عبر المسؤول (Admin) فقط.'
              : 'بدّل تبويب التصنيف لعرض المزوّدين المتاحين.'}
          </p>
          {isAdmin && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => openCreateModal(typeFilter === 'all' ? 'agency' : typeFilter)}
                className="min-h-[42px] px-4 rounded-xl bg-teal-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة مزوّد جديد وربط حسابه</span>
              </button>
            </div>
          )}
        </div>
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {filteredProviders.map((prov) => {
          const Icon = getProviderIcon(prov.providerType);
          const provTrips = trips.filter((t) => doesTripBelongToProvider(t, prov));
          const provTripsCount = provTrips.length;
          const provTripIds = new Set(provTrips.map((t) => t.id));
          const provOrdersCount = bookings.filter(
            (b) =>
              doesBookingBelongToProvider(b, prov, provTripIds) &&
              b.status !== 'cancelled' &&
              b.status !== 'rejected',
          ).length;

          return (
            <article
              key={prov.id}
              className={`rounded-2xl border p-4 bg-white dark:bg-slate-900 space-y-3 ${
                prov.isActive
                  ? 'border-slate-200 dark:border-slate-800'
                  : 'border-rose-200 dark:border-rose-900/70 opacity-85'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-extrabold text-slate-900 dark:text-white truncate">
                      {prov.name}
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5">
                      <span>{PROVIDER_TYPE_LABELS[prov.providerType]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{getCityNameAr(prov.branchCityId)}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          prov.isActive
                            ? 'text-emerald-700 dark:text-emerald-400 font-bold'
                            : 'text-rose-700 dark:text-rose-400 font-bold'
                        }
                      >
                        {prov.isActive ? 'نشط' : 'موقوف'}
                      </span>
                    </p>
                  </div>
                </div>

                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 inline-flex items-center gap-1 shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                  {VERIFICATION_STATUS_LABELS[prov.verificationStatus]}
                </span>
              </div>

              {/* Account Isolation Info */}
              <div className="rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <UserCheck className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                  <span className="font-semibold">الحساب:</span>
                  <span className="font-mono-tabular font-bold text-slate-900 dark:text-white" dir="ltr">
                    {prov.username}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular text-[11px]" dir="ltr">
                    {prov.ownerUid}
                  </span>
                  {prov.authEmail && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular text-[11px]" dir="ltr">
                        {prov.authEmail}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  {resolveProviderLinkStatus(prov) === 'linked' ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-300">
                      <ShieldCheck className="w-3 h-3" />
                      حساب مربوط (Firebase Auth)
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 px-1.5 py-0.5 text-[10px] font-bold text-amber-900 dark:text-amber-200">
                      <Lock className="w-3 h-3" />
                      بانتظار الربط (pending_link)
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-mono-tabular" dir="ltr">{prov.phone}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    عمولة: {formatCommissionRuleLabel(resolveCommissionSpec(prov, prov.commissionCurrency ?? 'YER'))}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{COLLECTED_BY_LABELS[prov.defaultCollectedBy]}</span>
                  {prov.stationLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{prov.stationLabel}</span>
                    </>
                  )}
                  {prov.vehicleCategory && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{VEHICLE_CATEGORY_LABELS[prov.vehicleCategory]}</span>
                    </>
                  )}
                  {prov.seatCapacity && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">{prov.seatCapacity} مقاعد</span>
                    </>
                  )}
                </div>
              </div>

              {/* Metrics & Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="text-xs text-slate-600 dark:text-slate-400 font-mono-tabular">
                  {provTripsCount} رحلات · {provOrdersCount} طلبات نشطة
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenProviderOrders(prov.id)}
                    className="min-h-[40px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>فتح لوحة الطلبات</span>
                  </button>
                  {isAdmin && (
                    <>
                      <button
                        type="button"
                        onClick={() => setLedgerProvider(prov)}
                        className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                        <span>دفتر الحسابات</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCreateTripProvider(prov)}
                        className="min-h-[40px] px-3 rounded-xl border border-teal-300 dark:border-teal-800 text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>إضافة رحلة</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(prov)}
                        className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>تعديل</span>
                      </button>
                      <button
                        type="button"
                        disabled={!prov.isActive && resolveProviderLinkStatus(prov) === 'pending_link'}
                        title={
                          !prov.isActive && resolveProviderLinkStatus(prov) === 'pending_link'
                            ? 'أكمل ربط حساب Firebase Auth أولاً لتفعيل المزوّد'
                            : undefined
                        }
                        onClick={() => {
                          void handleToggleActive(prov);
                        }}
                        className={`min-h-[40px] px-3 rounded-xl border text-xs font-bold flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                          prov.isActive
                            ? 'border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                            : 'border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                        }`}
                      >
                        <Power className="w-3.5 h-3.5" />
                        <span>{prov.isActive ? 'إيقاف' : 'تفعيل'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openDeleteModal(prov)}
                        aria-label={`حذف المزوّد ${prov.name}`}
                        className="min-h-[40px] px-3 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
      )}

      {/* Add / Edit Provider Modal */}
      {isAdmin && modalOpen && (
        <div
          dir="rtl"
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label={editingId ? 'تعديل بيانات المزوّد' : 'إضافة مزوّد جديد وربط حسابه'}
        >
          <div className="w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3.5">
              <div>
                <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                  {editingId ? 'تعديل بيانات وحساب المزوّد' : 'إضافة مزوّد جديد وربط حسابه'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  كل مزوّد يُعزل تلقائياً لعرض رحلاته وطلباته فقط (musafir_provider)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="إغلاق نافذة المزوّد"
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="p-5 space-y-4">
              {formError && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs font-semibold text-rose-800 dark:text-rose-200">
                  {formError}
                </div>
              )}

              {/* Provider Type Selector */}
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'agency', label: 'مكتب سفريات', icon: Building2 },
                    { id: 'personal_bus', label: 'باص شخصي', icon: Bus },
                    { id: 'private_car', label: 'مركبة خاصة', icon: Car },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = form.providerType === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleTypeChange(item.id)}
                      className={`min-h-[48px] rounded-xl border px-2 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                        active
                          ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                          : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Core Identity */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    {form.providerType === 'agency' ? 'اسم مكتب السفريات' : 'اسم المالك / السائق'}
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder={form.providerType === 'agency' ? 'مثال: مكتب الراحة للسفريات' : 'مثال: الكابتن فهد علي'}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    رقم الهاتف / التواصل
                  </label>
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+967770000000"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Branch & Location */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    المدينة الرئيسية
                  </label>
                  <select
                    value={form.branchCityId}
                    onChange={(e) => setForm({ ...form, branchCityId: e.target.value as MusafirCityId })}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                  >
                    {MUSAFIR_CITIES.map((c) => (
                      <option key={c.cityId} value={c.cityId}>
                        {c.nameAr}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    المحطة / الفرزة
                  </label>
                  <input
                    type="text"
                    value={form.stationLabel ?? ''}
                    onChange={(e) => setForm({ ...form, stationLabel: e.target.value })}
                    placeholder="مثال: محطة كالتكس"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    حالة التوثيق
                  </label>
                  <select
                    value={form.verificationStatus}
                    onChange={(e) =>
                      setForm({ ...form, verificationStatus: e.target.value as VerificationStatus })
                    }
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                  >
                    {(Object.keys(VERIFICATION_STATUS_LABELS) as VerificationStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {VERIFICATION_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {form.providerType === 'agency' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    عنوان المكتب التفصيلي
                  </label>
                  <input
                    type="text"
                    value={form.officeAddress ?? ''}
                    onChange={(e) => setForm({ ...form, officeAddress: e.target.value })}
                    placeholder="الحي، الشارع، عدن"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                  />
                </div>
              )}

              {/* Vehicle Specs for Personal Bus / Private Car */}
              {(form.providerType === 'personal_bus' || form.providerType === 'private_car') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      فئة المركبة
                    </label>
                    <select
                      value={form.vehicleCategory}
                      onChange={(e) =>
                        setForm({ ...form, vehicleCategory: e.target.value as VehicleCategory })
                      }
                      className="w-full min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-white"
                    >
                      {(form.providerType === 'personal_bus'
                        ? PERSONAL_BUS_CATEGORIES
                        : PRIVATE_CAR_CATEGORIES
                      ).map((vc) => (
                        <option key={vc} value={vc}>
                          {VEHICLE_CATEGORY_LABELS[vc]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      سعة المقاعد
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={form.seatCapacity ?? 4}
                      onChange={(e) => setForm({ ...form, seatCapacity: Number(e.target.value) })}
                      className="w-full min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono-tabular text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              )}

              {/* Capabilities */}
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer min-h-[36px]">
                  <input
                    type="checkbox"
                    checked={Boolean(form.supportsParcels)}
                    onChange={(e) => setForm({ ...form, supportsParcels: e.target.checked })}
                    className="w-4 h-4 accent-teal-700"
                  />
                  <span>يدعم شحن الطرود</span>
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer min-h-[36px]">
                  <input
                    type="checkbox"
                    checked={Boolean(form.allowFullCharter)}
                    onChange={(e) => setForm({ ...form, allowFullCharter: e.target.checked })}
                    className="w-4 h-4 accent-teal-700"
                  />
                  <span>يدعم الاستئجار الكامل</span>
                </label>
                {form.providerType === 'private_car' && (
                  <>
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer min-h-[36px]">
                      <input
                        type="checkbox"
                        checked={Boolean(form.supportsSeatSharing)}
                        onChange={(e) => setForm({ ...form, supportsSeatSharing: e.target.checked })}
                        className="w-4 h-4 accent-teal-700"
                      />
                      <span>مشاركة مقاعد</span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer min-h-[36px]">
                      <input
                        type="checkbox"
                        checked={Boolean(form.supportsPrivateRide)}
                        onChange={(e) => setForm({ ...form, supportsPrivateRide: e.target.checked })}
                        className="w-4 h-4 accent-teal-700"
                      />
                      <span>مشوار خاص</span>
                    </label>
                  </>
                )}
              </div>

              {/* Financial Terms (Admin-Only) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    نمط العمولة
                  </label>
                  <select
                    value={form.commissionMode ?? 'percentage'}
                    onChange={(e) => {
                      const nextMode = e.target.value as CommissionMode;
                      const prevVal = Number(form.commissionValue ?? 8);
                      const nextVal =
                        nextMode === 'percentage'
                          ? Math.min(50, prevVal > 50 ? 8 : prevVal)
                          : prevVal <= 50
                            ? 1500
                            : prevVal;
                      setForm({
                        ...form,
                        commissionMode: nextMode,
                        commissionValue: nextVal,
                        commissionRate: deriveLegacyCommissionRate({
                          mode: nextMode,
                          value: nextVal,
                          fallbackRate: form.commissionRate,
                        }),
                      });
                    }}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="percentage">{COMMISSION_MODE_LABELS.percentage}</option>
                    <option value="fixed_per_seat">{COMMISSION_MODE_LABELS.fixed_per_seat}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    {(form.commissionMode ?? 'percentage') === 'percentage'
                      ? 'نسبة العمولة (0% – 50%)'
                      : `مبلغ ثابت لكل مقعد (${CURRENCY_LABELS[form.commissionCurrency ?? 'YER']})`}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      step={(form.commissionMode ?? 'percentage') === 'percentage' ? '0.1' : '1'}
                      min="0"
                      max={(form.commissionMode ?? 'percentage') === 'percentage' ? '50' : undefined}
                      value={form.commissionValue ?? Math.round((form.commissionRate || 0.08) * 100)}
                      onChange={(e) => {
                        const nextVal = Number(e.target.value);
                        const mode = form.commissionMode ?? 'percentage';
                        setForm({
                          ...form,
                          commissionValue: nextVal,
                          commissionRate: deriveLegacyCommissionRate({
                            mode,
                            value: nextVal,
                            fallbackRate: form.commissionRate,
                          }),
                        });
                      }}
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-mono-tabular text-slate-900 dark:text-white"
                    />
                    {(form.commissionMode ?? 'percentage') === 'fixed_per_seat' && (
                      <select
                        aria-label="عملة العمولة الثابتة"
                        value={form.commissionCurrency ?? 'YER'}
                        onChange={(e) =>
                          setForm({ ...form, commissionCurrency: e.target.value as CurrencyCode })
                        }
                        className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs text-slate-900 dark:text-white shrink-0"
                      >
                        {(Object.keys(CURRENCY_LABELS) as CurrencyCode[]).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    جهة التحصيل الافتراضية
                  </label>
                  <select
                    value={form.defaultCollectedBy}
                    onChange={(e) =>
                      setForm({ ...form, defaultCollectedBy: e.target.value as CollectedBy })
                    }
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-white"
                  >
                    {(Object.keys(COLLECTED_BY_LABELS) as CollectedBy[]).map((cb) => (
                      <option key={cb} value={cb}>
                        {COLLECTED_BY_LABELS[cb]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Dedicated Provider Account Binding */}
              <div className="rounded-xl border border-teal-200 dark:border-teal-900/70 bg-teal-50/40 dark:bg-teal-950/20 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-extrabold text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
                    <Link2 className="w-4 h-4" />
                    <span>ربط حساب المزوّد المستقل (Role: musafir_provider)</span>
                  </div>
                  {isFormFirebaseMode && (
                    <span
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-md border ${
                        isFormAccountLinked
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                          : canProvisionWithSecret
                            ? 'bg-teal-50 dark:bg-teal-950/60 border-teal-300 dark:border-teal-800 text-teal-900 dark:text-teal-200'
                            : 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      {isFormAccountLinked
                        ? 'مربوط وموثّق'
                        : canProvisionWithSecret
                          ? 'جاهز للإنشاء والربط عند الحفظ'
                          : 'بانتظار الربط (pending_link)'}
                    </span>
                  )}
                </div>

                {/* Primary Credential: Password or Secret PIN tied to added Phone */}
                {isAdmin && isFormPendingLink && (
                  <div className="rounded-xl border border-teal-200 dark:border-teal-900 bg-white dark:bg-slate-900 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <label
                        htmlFor="musafir-provider-secret"
                        className="text-xs font-bold text-slate-800 dark:text-white flex items-center gap-1.5"
                      >
                        <Lock className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                        <span>كلمة السر أو رقم السر للدخول (6 خانات على الأقل)</span>
                      </label>
                      {initialPassword.length > 0 && (
                        <span
                          className={`text-[11px] font-bold ${
                            isValidSecretEntered
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          {isValidSecretEntered ? 'صالح للإنشاء والربط' : 'أدخل 6 أرقام أو أحرف على الأقل'}
                        </span>
                      )}
                    </div>

                    <div className="relative">
                      <input
                        id="musafir-provider-secret"
                        type={showInitialPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        dir="ltr"
                        value={initialPassword}
                        onChange={(e) => setInitialPassword(e.target.value)}
                        placeholder="مثال: 123456 أو كلمة سر (6 خانات على الأقل)"
                        className="w-full min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 pl-10 text-xs font-mono-tabular text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => setShowInitialPassword((v) => !v)}
                        aria-label={showInitialPassword ? 'إخفاء كلمة أو رقم السر' : 'إظهار كلمة أو رقم السر'}
                        className="absolute left-2 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showInitialPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>

                    <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 px-2.5 py-2 text-[11px] text-slate-700 dark:text-slate-300 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {!customEmailTrimmed || customEmailTrimmed.startsWith('phone_') ? (
                            <>
                              <strong>بيانات الدخول المعتمدة:</strong> رقم الهاتف المضاف (
                              <span className="font-mono-tabular font-bold" dir="ltr">
                                {normalizedPhonePreview || 'أدخل رقم الهاتف أعلى'}
                              </span>
                              ) + كلمة/رقم السر المضاف
                            </>
                          ) : (
                            <>
                              <strong>بيانات الدخول المعتمدة:</strong> البريد المخصّص (
                              <span className="font-mono-tabular font-bold" dir="ltr">
                                {customEmailTrimmed}
                              </span>
                              ) + كلمة/رقم السر المضاف
                            </>
                          )}
                        </span>
                        {customEmailTrimmed && !customEmailTrimmed.startsWith('phone_') && (
                          <button
                            type="button"
                            onClick={() => setForm((prev) => ({ ...prev, authEmail: '' }))}
                            className="text-[11px] font-bold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                          >
                            اعتماد رقم الهاتف بدلاً من البريد
                          </button>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        تُستخدم كلمة السر أو رقم السر لإنشاء حساب المزوّد في Firebase Auth فوراً ولا تُخزّن أبداً في Firestore أو التخزين المحلي.
                      </p>
                    </div>
                  </div>
                )}

                {/* Quick Lookup by Email or Phone */}
                {isFormFirebaseMode && (
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      أو بحث سريع بالبريد أو الهاتف لمطابقة حساب مسجّل مسبقاً
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        dir="ltr"
                        value={lookupQuery}
                        onChange={(e) => setLookupQuery(e.target.value)}
                        placeholder="+967770000000 أو provider@domain.com"
                        className="flex-1 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={lookupBusy}
                        onClick={() => {
                          void handleQuickAccountLookup();
                        }}
                        className="min-h-[40px] px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-teal-700 dark:hover:bg-teal-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer shrink-0"
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>{lookupBusy ? 'جارٍ البحث...' : 'بحث ومطابقة'}</span>
                      </button>
                      {isFormAccountLinked && (
                        <button
                          type="button"
                          onClick={handleClearAccountMatch}
                          className="min-h-[40px] px-3 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer shrink-0"
                        >
                          فك المطابقة
                        </button>
                      )}
                    </div>
                    {lookupNotice && (
                      <p
                        className={`text-[11px] font-semibold ${
                          lookupNotice.tone === 'ok'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : lookupNotice.tone === 'err'
                              ? 'text-rose-700 dark:text-rose-300'
                              : 'text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {lookupNotice.text}
                      </p>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      اسم المستخدم / المعرّف
                    </label>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={form.username}
                      onChange={(e) => setForm({ ...form, username: e.target.value })}
                      placeholder="alraha_office"
                      className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      ownerUid (قراءة فقط / من الخادم)
                    </label>
                    <input
                      type="text"
                      readOnly
                      dir="ltr"
                      value={form.ownerUid ?? ''}
                      placeholder="يُستخرج بعد الربط أو الحفظ"
                      className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 text-xs font-mono-tabular text-slate-700 dark:text-slate-300 cursor-default"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      نمط الربط
                    </label>
                    <input
                      type="text"
                      readOnly
                      value="حساب Firebase Auth فعلي"
                      className="w-full min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-default"
                    />
                  </div>
                </div>
                {isFormFirebaseMode && (
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      البريد الإلكتروني للحساب (اختياري — اتركه فارغاً لاعتماد الدخول برقم الهاتف)
                    </label>
                    <input
                      type="email"
                      dir="ltr"
                      value={form.authEmail ?? ''}
                      onChange={(e) => setForm({ ...form, authEmail: e.target.value })}
                      placeholder={derivedPhoneEmailPreview || 'phone_9677...@phone.alawayn.app'}
                      className="w-full min-h-[40px] rounded-lg border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-white"
                    />
                  </div>
                )}
                <div className="space-y-1">
                  <label
                    className={`inline-flex items-center gap-2 text-xs font-semibold ${
                      isActivationLocked
                        ? 'text-slate-400 dark:text-slate-500 cursor-not-allowed'
                        : 'text-slate-700 dark:text-slate-300 cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={isActivationLocked}
                      checked={isActivationLocked ? false : form.isActive}
                      onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                      className="w-4 h-4 accent-teal-700 disabled:opacity-50"
                    />
                    <span>الحساب مفعّل ويمكنه استقبال الطلبات وإضافة الرحلات</span>
                  </label>
                  {isActivationLocked && (
                    <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300 flex items-center gap-1">
                      <Lock className="w-3 h-3 shrink-0" />
                      <span>
                        أدخل رقم الهاتف وكلمة/رقم السر (6 خانات على الأقل) أعلاه أو طابق حساباً موجوداً لتفعيل الحساب عند الحفظ.
                      </span>
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'جارٍ الحفظ...' : editingId ? 'حفظ التعديلات' : 'إضافة المزوّد وربط الحساب'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin-Only Delete Confirmation Modal */}
      {isAdmin && deleteTarget && deleteContext && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label={`تأكيد حذف المزوّد ${deleteTarget.name}`}
        >
          <div className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
                <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                  تأكيد حذف المزوّد (حصري للمسؤول)
                </h3>
              </div>
              <button
                type="button"
                onClick={closeDeleteModal}
                disabled={deleting}
                aria-label="إغلاق نافذة تأكيد الحذف"
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3 text-xs space-y-1">
                <div className="font-extrabold text-slate-900 dark:text-white">
                  {deleteTarget.name}
                </div>
                <div className="text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-mono-tabular" dir="ltr">{deleteTarget.username}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {deleteContext.isSandbox ? 'تجريبي (local_sandbox)' : 'حساب فعلي (Firebase Auth)'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-tabular">
                    {deleteContext.totalTripsCount} رحلة · {deleteContext.activeBookingsCount} طلب نشط
                  </span>
                </div>
              </div>

              {deleteContext.requiresReason ? (
                <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 p-3.5 space-y-2.5 text-xs text-amber-950 dark:text-amber-200">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>تنبيه حماية السجل المحاسبي</span>
                  </p>
                  <p className="leading-relaxed">
                    هذا المزوّد مرتبط بحساب فعلي ولديه{' '}
                    <span className="font-mono-tabular font-bold">{deleteContext.totalTripsCount}</span>{' '}
                    رحلة و
                    <span className="font-mono-tabular font-bold">{deleteContext.activeBookingsCount}</span>{' '}
                    طلب نشط. يُنصح باستخدام <strong>«إيقاف الحساب»</strong> بدلاً من الحذف للحفاظ على
                    التقارير المالية والتدقيق.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      void handleSuspendInsteadOfDelete();
                    }}
                    className="min-h-[40px] px-3.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>
                      {deleteTarget.isActive ? 'إيقاف الحساب بدلاً من الحذف (موصى به)' : 'إغلاق — الحساب موقوف بالفعل'}
                    </span>
                  </button>
                </div>
              ) : (
                <div className="rounded-xl border border-teal-200 dark:border-teal-900/70 bg-teal-50/50 dark:bg-teal-950/25 p-3 text-xs text-teal-900 dark:text-teal-200 leading-relaxed">
                  سيتم حذف سجل المزوّد من القائمة مع تنظيف{' '}
                  <span className="font-mono-tabular font-bold">{deleteContext.sandboxTripsCount}</span>{' '}
                  رحلة تجريبية فقط (إن وجدت) وحجوزاتها، ولن يتم حذف أي رحلة حقيقية محلية أو سحابية (
                  <span className="font-mono-tabular font-bold">{deleteContext.realTripsCount}</span>{' '}
                  محفوظة). تُسجَّل العملية في سجل التدقيق.
                </div>
              )}

              {deleteContext.realTripsCount > 0 && deleteContext.isSandbox && (
                <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  ملاحظة: توجد {deleteContext.realTripsCount} رحلة حقيقية (غير تجريبية) مرتبطة بهذا
                  المعرّف وسيتم الاحتفاظ بها دون حذف.
                </p>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="musafir-delete-reason"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  {deleteContext.requiresReason
                    ? 'سبب الحذف الإداري (إلزامي عند الحذف مع وجود سجلات مرتبطة)'
                    : 'سبب الحذف (اختياري للتوثيق في سجل التدقيق)'}
                </label>
                <textarea
                  id="musafir-delete-reason"
                  rows={2}
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder={
                    deleteContext.requiresReason
                      ? 'اكتب سبب الحذف الإداري بوضوح...'
                      : 'مثال: إزالة حساب مكرر أو منتهي التعاقد'
                  }
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
              </div>

              {deleteError && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2 text-xs font-semibold text-rose-800 dark:text-rose-200">
                  {deleteError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={closeDeleteModal}
                  disabled={deleting}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer disabled:opacity-50"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={deleting || (deleteContext.requiresReason && !deleteReason.trim())}
                  onClick={() => {
                    void handleConfirmDelete();
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>
                    {deleting
                      ? 'جارٍ الحذف...'
                      : deleteContext.requiresReason
                        ? 'تأكيد الحذف النهائي مع السبب'
                        : 'تأكيد حذف المزوّد'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {isAdmin && createTripProvider && (
        <MusafirCreateTripModal
          provider={createTripProvider}
          actor={actor}
          onClose={() => setCreateTripProvider(null)}
          onCreated={async (trip, meta) => {
            if (meta?.cloudSynced === false) {
              onNotify(
                `حُفظت الرحلة (${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)}) محلياً لكن فشل رفعها إلى السحابة: ${meta.cloudError ?? 'فشل غير معروف'}`,
                'error',
              );
            } else {
              onNotify(
                `تمت إضافة رحلة «${createTripProvider.name}» (${getCityNameAr(trip.originCityId)} ← ${getCityNameAr(trip.destinationCityId)}) ونشرها سحابياً بنجاح.`,
                'info',
              );
            }
            await onRefresh();
          }}
        />
      )}

      {isAdmin && ledgerProvider && (
        <div
          dir="rtl"
          className="fixed inset-0 z-[58] flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label={`دفتر حسابات ${ledgerProvider.name}`}
        >
          <div className="w-full sm:max-w-5xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3.5">
              <div>
                <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                  دفتر الحسابات الإداري — {ledgerProvider.name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  معاينة شاملة للمبيعات والعمولات والتسويات وكشوف العملاء منفصلة حسب العملة
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLedgerProvider(null)}
                aria-label="إغلاق دفتر الحسابات"
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5">
              <MusafirLedgerView
                provider={ledgerProvider}
                trips={trips}
                bookings={bookings}
                ledgerEntries={ledgerEntries}
                actor={actor}
                isAdmin={true}
                onRefresh={onRefresh}
                onNotify={onNotify}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
