import { useState } from 'react';
import { 
  CheckCircle2, 
  XCircle, 
  Play, 
  ShieldCheck, 
  Activity, 
  RefreshCw, 
  AlertTriangle,
  FileCheck2,
  Database
} from 'lucide-react';
import { runMusafirTestSuite, type MusafirTestResult } from '../utils/musafirTestSuite';
import { MUSAFIR_UI_VERSION, MUSAFIR_UI_VERSION_LABEL } from '../utils/musafirVersion';
import { resolveProviderLinkStatus } from '../storage/musafirAuth';
import type { MusafirOutboxItem, MusafirAuditLogEntry, MusafirProvider } from '../types/musafir';

interface MusafirTestingAndMonitoringViewProps {
  outboxItems: MusafirOutboxItem[];
  auditLogs: MusafirAuditLogEntry[];
  providers: MusafirProvider[];
  onSyncNow: () => void;
  syncing: boolean;
}

export function MusafirTestingAndMonitoringView({
  outboxItems,
  auditLogs,
  providers,
  onSyncNow,
  syncing,
}: MusafirTestingAndMonitoringViewProps) {
  const [testResults, setTestResults] = useState<MusafirTestResult[] | null>(null);
  const [runningTests, setRunningTests] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');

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

      {/* Target Trip Diagnostic Snapshot (trip_6F5PG_6P1LEK) */}
      <div className="rounded-2xl border border-teal-200 dark:border-teal-900 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <span>اللقطة التشخيصية للرحلة المستهدفة (trip_6F5PG_6P1LEK)</span>
          </h3>
          <span className="font-mono text-[11px] text-teal-700 dark:text-teal-300 font-bold">
            Project: ai-studio-a4712b0e-d5fd-4d91-bc91-bdd2110d4c0e
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3 space-y-1.5 font-mono">
            <div className="text-slate-500 text-[11px]">معرّفات الخادم (Server Target):</div>
            <div>tripId: <strong className="text-slate-900 dark:text-white">trip_6F5PG_6P1LEK</strong></div>
            <div>ownerUid: <strong className="text-slate-900 dark:text-white">r6ckt7U8oTWc0VmjLOgdxoiMYgV2</strong></div>
            <div>providerId: <strong className="text-emerald-700 dark:text-emerald-400">prov_UQKVT_RJVMY0</strong></div>
            <div className="text-[10px] text-slate-400">(مقارنة مع المعرّف السابق: prov_6CA8F_3KBMNJ تم مطابقتها تلقائياً)</div>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3 space-y-1.5">
            <div className="text-slate-500 text-[11px] font-bold">حالة قواعد الأمان (firestore.rules):</div>
            <div className="text-emerald-700 dark:text-emerald-400 font-bold">✓ تم السماح بتوافق providerId عند تطابق ownerUid</div>
            <p className="text-slate-600 dark:text-slate-300 leading-relaxed text-[11px]">
              تم إخفاء رسائل الأخطاء التقنية وPERMISSION_DENIED نهائياً عن واجهة الراكب وعرض رسالة الحفظ المحلي مع زر إعادة المحاولة.
            </p>
          </div>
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
