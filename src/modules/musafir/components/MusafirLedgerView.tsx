import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Banknote,
  BookOpen,
  CloudUpload,
  FilePlus2,
  Lock,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import {
  isRealFirebaseProviderMode,
  normalizeMusafirPhone,
  resolveProviderLinkStatus,
} from '../storage/musafirAuth';
import {
  lockMusafirLedgerPeriod,
  recordMusafirLedgerAction,
  retryUploadMusafirLedgerEntry,
  reverseMusafirLedgerEntry,
  type MusafirActor,
  type RecordMusafirLedgerActionInput,
} from '../storage/musafirDb';
import {
  CURRENCY_LABELS,
  CUSTOMER_LEDGER_STATUS_LABELS,
  EXPENSE_CATEGORY_LABELS,
  LEDGER_ENTRY_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  type CurrencyCode,
  type CustomerLedgerStatus,
  type ExpenseCategory,
  type MusafirBooking,
  type MusafirLedgerEntry,
  type MusafirProvider,
  type MusafirTrip,
  type PaymentMethod,
} from '../types/musafir';
import {
  formatCommissionRuleLabel,
  formatCurrencyAmount,
  resolveCommissionSpec,
} from '../utils/musafirFinance';
import {
  buildCustomerLedgerStatements,
  computeProviderLedgerSummary,
  doesLedgerEntryBelongToProvider,
  type CustomerCurrencyStatement,
} from '../utils/musafirLedger';
import { MusafirCustomerStatementPrintView } from './MusafirCustomerStatementPrintView';

interface MusafirLedgerViewProps {
  provider: MusafirProvider;
  trips: MusafirTrip[];
  bookings: MusafirBooking[];
  ledgerEntries: MusafirLedgerEntry[];
  actor: MusafirActor;
  isAdmin?: boolean;
  onRefresh: () => Promise<void> | void;
  onNotify: (msg: string, tone?: 'info' | 'error' | 'warning') => void;
}

type ModalMode =
  | { kind: 'receipt'; preset?: CustomerCurrencyStatement }
  | { kind: 'manual'; preset?: CustomerCurrencyStatement }
  | { kind: 'expense' }
  | { kind: 'settlement'; currency: CurrencyCode; suggestedAmount: number }
  | null;

export function MusafirLedgerView({
  provider,
  trips,
  bookings,
  ledgerEntries,
  actor,
  isAdmin = false,
  onRefresh,
  onNotify,
}: MusafirLedgerViewProps) {
  const [subTab, setSubTab] = useState<'office' | 'customers'>('office');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | CustomerLedgerStatus>('all');
  const [currencyFilter, setCurrencyFilter] = useState<'all' | CurrencyCode>('all');
  const [expandedCustomerKey, setExpandedCustomerKey] = useState<string | null>(null);
  const [printStatement, setPrintStatement] = useState<CustomerCurrencyStatement | null>(null);

  const [modalMode, setModalMode] = useState<ModalMode>(null);
  const [formPhone, setFormPhone] = useState('');
  const [formName, setFormName] = useState('');
  const [formCurrency, setFormCurrency] = useState<CurrencyCode>(
    provider.commissionCurrency ?? 'YER',
  );
  const [formAmount, setFormAmount] = useState('');
  const [formEntryType, setFormEntryType] = useState<
    'payment_receipt' | 'manual_debit' | 'manual_credit' | 'refund' | 'discount_waiver' | 'operational_expense' | 'platform_settlement'
  >('payment_receipt');
  const [formPayMethod, setFormPayMethod] = useState<PaymentMethod>('cash');
  const [formTransferRef, setFormTransferRef] = useState('');
  const [formTransferProvider, setFormTransferProvider] = useState('');
  const [formExpenseCategory, setFormExpenseCategory] = useState<ExpenseCategory>('fuel');
  const [formEntryDate, setFormEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formDueDate, setFormDueDate] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [retryingEntryId, setRetryingEntryId] = useState<string | null>(null);
  const [reversingEntryId, setReversingEntryId] = useState<string | null>(null);
  const [lockPeriodDate, setLockPeriodDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [lockingPeriod, setLockingPeriod] = useState(false);

  const isLockedPendingLink = useMemo(
    () =>
      isRealFirebaseProviderMode(provider.authLinkMode) &&
      (!provider.isActive || resolveProviderLinkStatus(provider) === 'pending_link'),
    [provider],
  );

  const providerEntries = useMemo(
    () => ledgerEntries.filter((e) => doesLedgerEntryBelongToProvider(e, provider)),
    [ledgerEntries, provider],
  );

  const currencySummaries = useMemo(
    () =>
      computeProviderLedgerSummary({
        provider,
        trips,
        bookings,
        ledgerEntries: providerEntries,
      }),
    [provider, trips, bookings, providerEntries],
  );

  const customerStatements = useMemo(
    () => buildCustomerLedgerStatements({ entries: providerEntries }),
    [providerEntries],
  );

  const filteredStatements = useMemo(() => {
    const cleanQuery = searchQuery.trim().toLowerCase();
    const normalizedSearchPhone = normalizeMusafirPhone(searchQuery.trim());
    return customerStatements.filter((st) => {
      if (statusFilter !== 'all' && st.status !== statusFilter) return false;
      if (currencyFilter !== 'all' && st.currency !== currencyFilter) return false;
      if (cleanQuery) {
        const matchesName = st.customerName.toLowerCase().includes(cleanQuery);
        const matchesRawPhone = st.customerPhone.toLowerCase().includes(cleanQuery);
        const matchesNormPhone =
          Boolean(normalizedSearchPhone) && st.customerPhone.includes(normalizedSearchPhone);
        if (!matchesName && !matchesRawPhone && !matchesNormPhone) return false;
      }
      return true;
    });
  }, [customerStatements, statusFilter, currencyFilter, searchQuery]);

  const officeOperations = useMemo(
    () =>
      providerEntries
        .filter(
          (e) => e.entryType === 'operational_expense' || e.entryType === 'platform_settlement',
        )
        .slice()
        .reverse(),
    [providerEntries],
  );

  const commissionSpec = useMemo(
    () => resolveCommissionSpec(provider, provider.commissionCurrency ?? 'YER'),
    [provider],
  );

  const availableCurrencies = useMemo(() => {
    const set = new Set<CurrencyCode>(currencySummaries.map((s) => s.currency));
    if (set.size === 0) set.add(provider.commissionCurrency ?? 'YER');
    return Array.from(set);
  }, [currencySummaries, provider.commissionCurrency]);

  const openActionModal = (mode: ModalMode) => {
    if (!mode) return;
    setFormError(null);
    setFormEntryDate(new Date().toISOString().slice(0, 10));
    setFormDueDate('');
    setFormTransferRef('');
    setFormTransferProvider('');

    if (mode.kind === 'receipt') {
      setFormEntryType('payment_receipt');
      setFormPayMethod('cash');
      setFormPhone(mode.preset?.customerPhone ?? '');
      setFormName(mode.preset?.customerName ?? '');
      setFormCurrency(mode.preset?.currency ?? availableCurrencies[0] ?? 'YER');
      setFormAmount(
        mode.preset && mode.preset.netBalance > 0 ? String(mode.preset.netBalance) : '',
      );
      setFormDescription(
        mode.preset ? `سند قبض من ${mode.preset.customerName}` : 'سند قبض دفعة عميل',
      );
    } else if (mode.kind === 'manual') {
      setFormEntryType('manual_debit');
      setFormPayMethod('cash');
      setFormPhone(mode.preset?.customerPhone ?? '');
      setFormName(mode.preset?.customerName ?? '');
      setFormCurrency(mode.preset?.currency ?? availableCurrencies[0] ?? 'YER');
      setFormAmount('');
      setFormDescription('');
    } else if (mode.kind === 'expense') {
      setFormEntryType('operational_expense');
      setFormExpenseCategory('fuel');
      setFormPhone('');
      setFormName(provider.name);
      setFormCurrency(availableCurrencies[0] ?? 'YER');
      setFormAmount('');
      setFormDescription('');
    } else if (mode.kind === 'settlement') {
      setFormEntryType('platform_settlement');
      setFormPayMethod('transfer');
      setFormPhone('');
      setFormName(provider.name);
      setFormCurrency(mode.currency);
      setFormAmount(mode.suggestedAmount > 0 ? String(mode.suggestedAmount) : '');
      setFormDescription(`تسوية عمولة المنصة — ${provider.name}`);
    }
    setModalMode(mode);
  };

  const handleSubmitModal = async (e: FormEvent) => {
    e.preventDefault();
    if (!modalMode) return;
    setFormError(null);
    const parsedAmount = Number(formAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError('أدخل مبلغاً صحيحاً أكبر من صفر.');
      return;
    }

    const input: RecordMusafirLedgerActionInput = {
      providerId: provider.id,
      entryType: formEntryType,
      customerPhone: formPhone.trim() || undefined,
      customerName: formName.trim() || undefined,
      currency: formCurrency,
      amount: parsedAmount,
      paymentMethod:
        formEntryType === 'operational_expense' ? undefined : formPayMethod,
      transferRef: formTransferRef.trim() || undefined,
      transferProvider: formTransferProvider.trim() || undefined,
      expenseCategory:
        formEntryType === 'operational_expense' ? formExpenseCategory : undefined,
      description: formDescription.trim(),
      entryDate: formEntryDate,
      dueDate: formDueDate.trim() || undefined,
    };

    setSaving(true);
    try {
      const res = await recordMusafirLedgerAction(input, actor);
      if (!res.ok) {
        setFormError(res.message);
        onNotify(res.message, 'error');
        return;
      }
      onNotify(res.message, res.cloudError ? 'warning' : 'info');
      setModalMode(null);
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleRetrySyncEntry = async (entryId: string) => {
    setRetryingEntryId(entryId);
    try {
      const res = await retryUploadMusafirLedgerEntry(entryId, actor);
      onNotify(res.message, res.cloudSynced ? 'info' : 'error');
      await onRefresh();
    } finally {
      setRetryingEntryId(null);
    }
  };

  const handleReverseEntry = async (entryId: string) => {
    setReversingEntryId(entryId);
    try {
      const res = await reverseMusafirLedgerEntry(
        entryId,
        'تسوية عكسية يدوية مع إبقاء القيد الأصلي للتدقيق',
        actor,
      );
      if (!res.ok) {
        onNotify(res.message, 'error');
        return;
      }
      onNotify(res.message, res.cloudError ? 'warning' : 'info');
      await onRefresh();
    } finally {
      setReversingEntryId(null);
    }
  };

  const handleLockPeriod = async () => {
    setLockingPeriod(true);
    try {
      const res = await lockMusafirLedgerPeriod(provider.id, lockPeriodDate, actor);
      if (!res.ok) {
        onNotify(res.message, 'error');
        return;
      }
      onNotify(res.message, 'info');
      await onRefresh();
    } finally {
      setLockingPeriod(false);
    }
  };

  const reversedTargetIds = useMemo(() => {
    const set = new Set<string>();
    for (const e of providerEntries) {
      if (e.reversalOfEntryId) set.add(e.reversalOfEntryId);
    }
    return set;
  }, [providerEntries]);

  return (
    <div dir="rtl" className="space-y-4">
      {/* Pending Link / Suspended Guard Banner */}
      {isLockedPendingLink && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/35 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-200">
          <Lock className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-extrabold">
              القيود المالية والتسويات مقفلة مؤقتاً: الحساب بانتظار الربط (pending_link) أو غير مفعّل
            </p>
            <p className="text-[11px] opacity-90">
              يمكنك استعراض الأرصدة وكشوف الحسابات القائمة للقراءة، بينما تبقى عمليات القبض والمصروفات والتسويات محجوبة حتى تفعيل الحساب من المسؤول.
            </p>
          </div>
        </div>
      )}

      {/* Sub-view Bar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="أقسام دفتر الحسابات">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'office'}
            onClick={() => setSubTab('office')}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 cursor-pointer ${
              subTab === 'office'
                ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Wallet className="w-3.5 h-3.5" />
            <span>دفتر المكتب والمبيعات</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'customers'}
            onClick={() => setSubTab('customers')}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 cursor-pointer ${
              subTab === 'customers'
                ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>دفتر حسابات العملاء ({customerStatements.length})</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isLockedPendingLink}
            onClick={() => openActionModal({ kind: 'receipt' })}
            className="min-h-[40px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>تسجيل سند قبض</span>
          </button>

          <button
            type="button"
            disabled={isLockedPendingLink}
            onClick={() => openActionModal({ kind: 'expense' })}
            className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>مصروف تشغيلي</span>
          </button>
        </div>
      </div>

      {/* SUB-VIEW 1: PROVIDER / OFFICE ACCOUNTING */}
      {subTab === 'office' ? (
        <div className="space-y-4">
          {/* Commission Authority & Period Lock Notice */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-700 dark:text-slate-300">
              <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span>
                نموذج عمولة المنصة المعتمد:{' '}
                <strong className="font-mono-tabular text-slate-900 dark:text-white">
                  {formatCommissionRuleLabel(commissionSpec)}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="text-slate-500 dark:text-slate-400">
                {isAdmin
                  ? 'صلاحية المسؤول نشطة — التسويات المعتمدة وقفل الفترات متاحة للإدارة'
                  : 'حقول عمولة المنصة والتسويات المعتمدة للقراءة فقط (تعديلها حصري للمسؤول)'}
              </span>
              {provider.lockedUntilDate && (
                <>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-bold text-amber-800 dark:text-amber-300">
                    فترة مقفلة حتى: <span className="font-mono-tabular">{provider.lockedUntilDate}</span>
                  </span>
                </>
              )}
            </div>

            {isAdmin && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <input
                  type="date"
                  aria-label="تاريخ قفل الفترة المرحّلة"
                  value={lockPeriodDate}
                  onChange={(e) => setLockPeriodDate(e.target.value)}
                  className="min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-mono-tabular text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={lockingPeriod || isLockedPendingLink}
                  onClick={() => void handleLockPeriod()}
                  className="min-h-[36px] px-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200 text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <Lock className="w-3 h-3" />
                  <span>{lockingPeriod ? 'جارٍ القفل...' : 'قفل فترة مرحّلة (Admin)'}</span>
                </button>
              </div>
            )}
          </div>

          {currencySummaries.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              لا توجد حركات مالية أو حجوزات مسجلة لهذا المزوّد بعد. ستُرحّل أي مبيعات أو سندات هنا مفصولة حسب العملة تلقائياً.
            </div>
          ) : (
            currencySummaries.map((sum) => (
              <div
                key={sum.currency}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                      ملخص الحسابات بعملة {sum.currency} ({CURRENCY_LABELS[sum.currency]})
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 mt-0.5">
                      <span className="font-mono-tabular">حجوزات مؤكدة: {sum.confirmedBookingsCount}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-tabular">ملغاة/مرفوضة (مستبعدة): {sum.cancelledOrRejectedCount}</span>
                      {sum.noShowCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">عدم حضور: {sum.noShowCount}</span>
                        </>
                      )}
                    </p>
                  </div>

                  {isAdmin && sum.unsettledCommission > 0 && (
                    <button
                      type="button"
                      disabled={isLockedPendingLink}
                      onClick={() =>
                        openActionModal({
                          kind: 'settlement',
                          currency: sum.currency,
                          suggestedAmount: sum.unsettledCommission,
                        })
                      }
                      className="min-h-[38px] px-3 rounded-xl border border-teal-700/30 dark:border-teal-500/40 text-teal-800 dark:text-teal-300 text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      تسجيل تسوية عمولة (Admin)
                    </button>
                  )}
                </div>

                {/* Primary 4 Financial Metrics */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      إجمالي المبيعات المؤكدة
                    </div>
                    <div className="font-mono-tabular text-lg font-extrabold text-slate-900 dark:text-white mt-1">
                      {formatCurrencyAmount(sum.confirmedGrossSales, sum.currency)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 space-y-0.5 font-mono-tabular">
                      <div>ركاب: {formatCurrencyAmount(sum.seatsGrossSales + sum.fullCharterGrossSales, sum.currency)}</div>
                      <div>طرود: {formatCurrencyAmount(sum.parcelsGrossSales, sum.currency)} · شباك: {formatCurrencyAmount(sum.walkInGrossSales, sum.currency)}</div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <Lock className="w-3 h-3" />
                      <span>عمولة المنصة ({isAdmin ? 'إدارة' : 'للقراءة فقط'})</span>
                    </div>
                    <div className="font-mono-tabular text-lg font-extrabold text-amber-700 dark:text-amber-300 mt-1">
                      {formatCurrencyAmount(sum.platformCommission, sum.currency)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono-tabular">
                      مسوّاة: {formatCurrencyAmount(sum.settledCommission, sum.currency)} · متبقية: {formatCurrencyAmount(sum.unsettledCommission, sum.currency)}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-teal-50/60 dark:bg-teal-950/25 p-3">
                    <div className="text-[11px] font-semibold text-teal-800 dark:text-teal-300">
                      صافي المكتب / المزوّد
                    </div>
                    <div className="font-mono-tabular text-lg font-extrabold text-teal-900 dark:text-teal-200 mt-1">
                      {formatCurrencyAmount(sum.netProviderRevenue, sum.currency)}
                    </div>
                    <div className="text-[11px] text-teal-800/80 dark:text-teal-300/80 mt-1 font-mono-tabular">
                      مصروفات تشغيلية: {formatCurrencyAmount(sum.operationalExpenses, sum.currency)}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      التحصيل الفعلي والذمم
                    </div>
                    <div className="font-mono-tabular text-lg font-extrabold text-emerald-700 dark:text-emerald-400 mt-1">
                      {formatCurrencyAmount(sum.netCashAfterExpenses, sum.currency)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 space-y-0.5 font-mono-tabular">
                      <div>مقبوض: {formatCurrencyAmount(sum.receiptsCollected, sum.currency)} · مسترجع: {formatCurrencyAmount(sum.refundsIssued, sum.currency)}</div>
                      <div>على العملاء (آجل): {formatCurrencyAmount(sum.outstandingReceivables, sum.currency)}</div>
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}

          {/* Office Expenses & Admin Settlements Feed */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold text-slate-800 dark:text-slate-200">
                سجل المصروفات التشغيلية والتسويات ({officeOperations.length})
              </h3>
            </div>

            {officeOperations.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                لا توجد مصروفات تشغيلية أو تسويات مسجلة بعد.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {officeOperations.map((entry) => (
                  <div
                    key={entry.id}
                    className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {entry.entryType === 'operational_expense' && entry.expenseCategory
                            ? EXPENSE_CATEGORY_LABELS[entry.expenseCategory]
                            : LEDGER_ENTRY_TYPE_LABELS[entry.entryType]}
                        </span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className="font-mono-tabular text-slate-500 dark:text-slate-400">
                          {entry.entryDate}
                        </span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span
                          className={
                            entry.syncState === 'synced'
                              ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              : entry.syncState === 'failed'
                                ? 'text-rose-700 dark:text-rose-400 font-bold'
                                : 'text-amber-700 dark:text-amber-400 font-semibold'
                          }
                        >
                          {entry.syncState === 'synced'
                            ? 'متزامن'
                            : entry.syncState === 'failed'
                              ? 'فشل الرفع'
                              : 'محلي / بانتظار الرفع'}
                        </span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">{entry.description}</p>
                      {entry.lastSyncError && (
                        <p className="text-[11px] text-rose-700 dark:text-rose-400">
                          {entry.lastSyncError}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-tabular font-extrabold text-slate-900 dark:text-white">
                        {formatCurrencyAmount(
                          entry.debitAmount > 0 ? entry.debitAmount : entry.creditAmount,
                          entry.currency,
                        )}
                      </span>
                      {entry.syncState === 'failed' && (
                        <button
                          type="button"
                          disabled={retryingEntryId === entry.id}
                          onClick={() => void handleRetrySyncEntry(entry.id)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw className={`w-3 h-3 ${retryingEntryId === entry.id ? 'animate-spin' : ''}`} />
                          <span>إعادة الرفع للسحابة</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* SUB-VIEW 2: CUSTOMER STATEMENTS & RECEIVABLES */
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-[1fr_180px] gap-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="بحث باسم العميل أو رقم الهاتف (077 / +967 / 00967)..."
                  className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-9 pl-3 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <select
                aria-label="تصفية حسب العملة"
                value={currencyFilter}
                onChange={(e) => setCurrencyFilter(e.target.value as 'all' | CurrencyCode)}
                className="min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-900 dark:text-white"
              >
                <option value="all">جميع العملات (مفصولة)</option>
                {availableCurrencies.map((c) => (
                  <option key={c} value={c}>
                    {c} ({CURRENCY_LABELS[c]})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="تصفية حالة الرصيد">
                {(
                  [
                    { id: 'all', label: 'الكل' },
                    { id: 'owes', label: 'عليه رصيد (آجل)' },
                    { id: 'overdue', label: 'متأخر السداد' },
                    { id: 'settled', label: 'مسدّد بالكامل' },
                    { id: 'credit_balance', label: 'له رصيد (دائن)' },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStatusFilter(st.id)}
                    className={`min-h-[38px] px-3 rounded-lg text-xs font-bold border cursor-pointer ${
                      statusFilter === st.id
                        ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                        : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={isLockedPendingLink}
                onClick={() => openActionModal({ kind: 'manual' })}
                className="min-h-[38px] px-3 rounded-lg border border-teal-700/30 dark:border-teal-500/40 text-teal-800 dark:text-teal-300 text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>قيد يدوي لعميل</span>
              </button>
            </div>
          </div>

          {/* Customer Statements List */}
          {filteredStatements.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              لا توجد حسابات عملاء مطابقة للبحث أو التصفية الحالية.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredStatements.map((st) => {
                const rowKey = `${st.customerPhone}::${st.currency}`;
                const isExpanded = expandedCustomerKey === rowKey || filteredStatements.length <= 3;

                return (
                  <div
                    key={rowKey}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
                  >
                    {/* Customer Header */}
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                          <span className="font-extrabold text-slate-900 dark:text-white">
                            {st.customerName}
                          </span>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span className="font-mono-tabular text-xs font-semibold text-slate-600 dark:text-slate-300" dir="ltr">
                            {st.customerPhone}
                          </span>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span className="font-mono-tabular text-xs font-bold text-slate-700 dark:text-slate-200">
                            {st.currency}
                          </span>
                          <span aria-hidden="true" className="text-slate-400">·</span>
                          <span
                            className={`text-xs font-extrabold ${
                              st.status === 'overdue'
                                ? 'text-rose-700 dark:text-rose-400'
                                : st.status === 'owes'
                                  ? 'text-amber-700 dark:text-amber-300'
                                  : st.status === 'credit_balance'
                                    ? 'text-teal-700 dark:text-teal-400'
                                    : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {CUSTOMER_LEDGER_STATUS_LABELS[st.status]}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400 font-mono-tabular">
                          <span>مدين: {formatCurrencyAmount(st.totalDebit, st.currency)}</span>
                          <span>دائن: {formatCurrencyAmount(st.totalCredit, st.currency)}</span>
                          <span className="font-extrabold text-slate-900 dark:text-white">
                            الرصيد:{' '}
                            {st.netBalance > 0
                              ? `عليه ${formatCurrencyAmount(st.netBalance, st.currency)}`
                              : st.netBalance < 0
                                ? `له ${formatCurrencyAmount(Math.abs(st.netBalance), st.currency)}`
                                : formatCurrencyAmount(0, st.currency)}
                          </span>
                          <span>حركات: {st.lines.length}</span>
                          {st.failedSyncCount > 0 && (
                            <span className="text-rose-700 dark:text-rose-400 font-sans font-bold">
                              تعذّر رفع {st.failedSyncCount} قيد
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Quick Per-Customer Actions */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isLockedPendingLink}
                          onClick={() => openActionModal({ kind: 'receipt', preset: st })}
                          className="min-h-[40px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Banknote className="w-3.5 h-3.5" />
                          <span>سند قبض / دفعة</span>
                        </button>

                        <button
                          type="button"
                          disabled={isLockedPendingLink}
                          onClick={() => openActionModal({ kind: 'manual', preset: st })}
                          className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-50 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <FilePlus2 className="w-3.5 h-3.5" />
                          <span>قيد يدوي</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setPrintStatement(st)}
                          className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>طباعة / مشاركة</span>
                        </button>

                        {filteredStatements.length > 3 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCustomerKey(isExpanded ? null : rowKey)
                            }
                            className="min-h-[40px] px-2.5 text-xs font-bold text-teal-700 dark:text-teal-400 underline cursor-pointer"
                          >
                            {isExpanded ? 'إخفاء الحركات' : 'عرض الحركات'}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Double-Entry Statement Lines */}
                    {isExpanded && (
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                        {/* Desktop Table */}
                        <div className="hidden sm:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                          <table className="w-full text-xs text-right border-collapse">
                            <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300">
                              <tr>
                                <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">التاريخ</th>
                                <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">البيان والحركة</th>
                                <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">مدين (عليه)</th>
                                <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">دائن (له)</th>
                                <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">الرصيد التراكمي</th>
                                <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">المزامنة</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {st.lines.map((line) => {
                                const e = line.entry;
                                const canReverse =
                                  !isLockedPendingLink &&
                                  !e.reversalOfEntryId &&
                                  !reversedTargetIds.has(e.id) &&
                                  e.entryType !== 'booking_reversal' &&
                                  e.entryType !== 'refund' &&
                                  (e.settlementLockStatus !== 'locked' || isAdmin);
                                return (
                                  <tr key={e.id}>
                                    <td className="py-2 px-2.5 font-mono-tabular whitespace-nowrap text-slate-600 dark:text-slate-400">
                                      {e.entryDate}
                                    </td>
                                    <td className="py-2 px-2.5">
                                      <div className="font-semibold text-slate-900 dark:text-white">
                                        {e.description}
                                      </div>
                                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5">
                                        <span>{LEDGER_ENTRY_TYPE_LABELS[e.entryType]}</span>
                                        {e.paymentMethod ? <span>· {PAYMENT_METHOD_LABELS[e.paymentMethod]}</span> : null}
                                        {e.dueDate ? <span>· استحقاق: {e.dueDate}</span> : null}
                                        {e.reversalOfEntryId ? (
                                          <span className="text-amber-800 dark:text-amber-300 font-mono-tabular">
                                            · عكس للمرجع: {e.reversalOfEntryId}
                                          </span>
                                        ) : null}
                                        {(e.settlementLockStatus === 'locked' || e.settlementLockStatus === 'settled') && (
                                          <span className="text-slate-700 dark:text-slate-300 font-semibold">
                                            · {e.settlementLockStatus === 'locked' ? 'فترة مقفلة' : 'مسوّاة'}
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-2 px-2.5 font-mono-tabular font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                                      {e.debitAmount > 0 ? formatCurrencyAmount(e.debitAmount, st.currency) : '—'}
                                    </td>
                                    <td className="py-2 px-2.5 font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                                      {e.creditAmount > 0 ? formatCurrencyAmount(e.creditAmount, st.currency) : '—'}
                                    </td>
                                    <td className="py-2 px-2.5 font-mono-tabular font-extrabold text-slate-900 dark:text-white whitespace-nowrap">
                                      {formatCurrencyAmount(line.runningBalance, st.currency)}
                                    </td>
                                    <td className="py-2 px-2.5 whitespace-nowrap">
                                      <div className="flex flex-col items-start gap-1">
                                        <span
                                          className={`text-[11px] font-semibold ${
                                            e.syncState === 'synced'
                                              ? 'text-emerald-700 dark:text-emerald-400'
                                              : e.syncState === 'failed'
                                                ? 'text-rose-700 dark:text-rose-400 font-bold'
                                                : 'text-amber-700 dark:text-amber-400'
                                          }`}
                                        >
                                          {e.syncState === 'synced'
                                            ? 'متزامن'
                                            : e.syncState === 'failed'
                                              ? 'فشل الرفع'
                                              : 'معلّق'}
                                        </span>
                                        {e.syncState === 'failed' && (
                                          <button
                                            type="button"
                                            disabled={retryingEntryId === e.id}
                                            onClick={() => void handleRetrySyncEntry(e.id)}
                                            className="px-2 py-1 rounded-md border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                                          >
                                            <CloudUpload className="w-3 h-3" />
                                            <span>إعادة الرفع للسحابة</span>
                                          </button>
                                        )}
                                        {canReverse && (
                                          <button
                                            type="button"
                                            disabled={reversingEntryId === e.id}
                                            onClick={() => void handleReverseEntry(e.id)}
                                            className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800"
                                          >
                                            <RotateCcw className="w-3 h-3" />
                                            <span>{reversingEntryId === e.id ? 'جارٍ العكس...' : 'قيد عكسي'}</span>
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>

                        {/* Mobile Stacked Cards */}
                        <div className="sm:hidden space-y-2">
                          {st.lines.map((line) => {
                            const e = line.entry;
                            const canReverse =
                              !isLockedPendingLink &&
                              !e.reversalOfEntryId &&
                              !reversedTargetIds.has(e.id) &&
                              e.entryType !== 'booking_reversal' &&
                              e.entryType !== 'refund' &&
                              (e.settlementLockStatus !== 'locked' || isAdmin);
                            return (
                              <div
                                key={e.id}
                                className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-slate-900 dark:text-white">
                                    {LEDGER_ENTRY_TYPE_LABELS[e.entryType]}
                                  </span>
                                  <span className="font-mono-tabular text-slate-500">{e.entryDate}</span>
                                </div>
                                <p className="text-slate-700 dark:text-slate-300">{e.description}</p>
                                {e.reversalOfEntryId && (
                                  <p className="text-[11px] font-mono-tabular text-amber-800 dark:text-amber-300">
                                    عكس للمرجع: {e.reversalOfEntryId}
                                  </p>
                                )}
                                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 font-mono-tabular">
                                  <span>مدين: {e.debitAmount > 0 ? formatCurrencyAmount(e.debitAmount, st.currency) : '—'}</span>
                                  <span className="text-emerald-700 dark:text-emerald-400">
                                    دائن: {e.creditAmount > 0 ? formatCurrencyAmount(e.creditAmount, st.currency) : '—'}
                                  </span>
                                  <span className="font-extrabold">
                                    الرصيد: {formatCurrencyAmount(line.runningBalance, st.currency)}
                                  </span>
                                </div>
                                {(e.syncState === 'failed' || canReverse) && (
                                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                                    {e.syncState === 'failed' && (
                                      <>
                                        <span className="text-[11px] text-rose-700 dark:text-rose-400">
                                          {e.lastSyncError || 'تعذّر رفع القيد'}
                                        </span>
                                        <button
                                          type="button"
                                          disabled={retryingEntryId === e.id}
                                          onClick={() => void handleRetrySyncEntry(e.id)}
                                          className="min-h-[34px] px-2.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] font-bold cursor-pointer"
                                        >
                                          إعادة الرفع للسحابة
                                        </button>
                                      </>
                                    )}
                                    {canReverse && (
                                      <button
                                        type="button"
                                        disabled={reversingEntryId === e.id}
                                        onClick={() => void handleReverseEntry(e.id)}
                                        className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                        <span>{reversingEntryId === e.id ? 'جارٍ العكس...' : 'قيد عكسي'}</span>
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Action Modal: Receipt / Manual Entry / Expense / Admin Settlement */}
      {modalMode && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="إضافة قيد أو سند في دفتر الحسابات"
        >
          <div className="w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
              <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
                {modalMode.kind === 'receipt'
                  ? 'تسجيل سند قبض / دفعة عميل'
                  : modalMode.kind === 'expense'
                    ? 'تسجيل مصروف تشغيلي للمزوّد'
                    : modalMode.kind === 'settlement'
                      ? 'تسجيل تسوية عمولة المنصة (Admin)'
                      : 'إضافة قيد يدوي لحساب عميل'}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                aria-label="إغلاق النافذة"
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmitModal(e)} className="p-5 space-y-3.5">
              {formError && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs font-semibold text-rose-800 dark:text-rose-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {modalMode.kind === 'manual' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    نوع القيد
                  </label>
                  <select
                    value={formEntryType}
                    onChange={(e) =>
                      setFormEntryType(
                        e.target.value as
                          | 'manual_debit'
                          | 'manual_credit'
                          | 'refund'
                          | 'discount_waiver',
                      )
                    }
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-900 dark:text-white"
                  >
                    <option value="manual_debit">قيد مدين يدوي (عليه)</option>
                    <option value="manual_credit">قيد دائن يدوي (له / دفعة)</option>
                    <option value="refund">سند استرجاع نقدي للعميل</option>
                    <option value="discount_waiver">خصم / إعفاء على حساب العميل</option>
                  </select>
                </div>
              )}

              {modalMode.kind === 'expense' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    تصنيف المصروف
                  </label>
                  <select
                    value={formExpenseCategory}
                    onChange={(e) => setFormExpenseCategory(e.target.value as ExpenseCategory)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-900 dark:text-white"
                  >
                    {(Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {EXPENSE_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(modalMode.kind === 'receipt' || modalMode.kind === 'manual') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      هاتف العميل (يُوحّد تلقائياً)
                    </label>
                    <input
                      type="tel"
                      required
                      dir="ltr"
                      value={formPhone}
                      onChange={(e) => setFormPhone(e.target.value)}
                      placeholder="077... / +967..."
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-mono-tabular text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      اسم العميل
                    </label>
                    <input
                      type="text"
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      placeholder="الاسم الثلاثي"
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    العملة (لا تُخلط)
                  </label>
                  <select
                    value={formCurrency}
                    onChange={(e) => setFormCurrency(e.target.value as CurrencyCode)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-bold text-slate-900 dark:text-white"
                  >
                    {(['YER', 'SAR', 'USD'] as CurrencyCode[]).map((c) => (
                      <option key={c} value={c}>
                        {c} ({CURRENCY_LABELS[c]})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    المبلغ
                  </label>
                  <input
                    type="number"
                    required
                    min="0.01"
                    step="any"
                    dir="ltr"
                    value={formAmount}
                    onChange={(e) => setFormAmount(e.target.value)}
                    placeholder="0"
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm font-mono-tabular font-bold text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {modalMode.kind !== 'expense' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      طريقة السداد
                    </label>
                    <select
                      value={formPayMethod}
                      onChange={(e) => setFormPayMethod(e.target.value as PaymentMethod)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-900 dark:text-white"
                    >
                      <option value="cash">نقداً</option>
                      <option value="transfer">حوالة مالية</option>
                      <option value="partial">دفع جزئي</option>
                      <option value="credit">آجل</option>
                      <option value="discount_waiver">خصم / إعفاء</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      تاريخ القيد
                    </label>
                    <input
                      type="date"
                      value={formEntryDate}
                      onChange={(e) => setFormEntryDate(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-mono-tabular text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              )}

              {modalMode.kind === 'expense' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    تاريخ المصروف
                  </label>
                  <input
                    type="date"
                    value={formEntryDate}
                    onChange={(e) => setFormEntryDate(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-mono-tabular text-slate-900 dark:text-white"
                  />
                </div>
              )}

              {formPayMethod === 'transfer' && modalMode.kind !== 'expense' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      رقم الحوالة (اختياري)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={formTransferRef}
                      onChange={(e) => setFormTransferRef(e.target.value)}
                      placeholder="123456789"
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-mono-tabular text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      جهة التحويل (اختياري)
                    </label>
                    <input
                      type="text"
                      value={formTransferProvider}
                      onChange={(e) => setFormTransferProvider(e.target.value)}
                      placeholder="الكريمي / العمقي / النجم"
                      className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                </div>
              )}

              {formEntryType === 'manual_debit' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                    تاريخ استحقاق السداد (اختياري)
                  </label>
                  <input
                    type="date"
                    value={formDueDate}
                    onChange={(e) => setFormDueDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-mono-tabular text-slate-900 dark:text-white"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                  البيان / الوصف
                </label>
                <input
                  type="text"
                  required
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="وصف واضح للحركة المالية"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {saving ? 'جارٍ الحفظ...' : 'حفظ القيد'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {printStatement && (
        <MusafirCustomerStatementPrintView
          provider={provider}
          statement={printStatement}
          onClose={() => setPrintStatement(null)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
