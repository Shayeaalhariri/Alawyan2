import {
  AlertTriangle,
  CloudUpload,
  History,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import {
  AUDIT_ACTION_LABELS,
  OUTBOX_STATUS_LABELS,
  type MusafirAuditLogEntry,
  type MusafirOutboxItem,
  type MusafirSyncSummary,
  type MusafirProvider,
} from '../types/musafir';
import type { MusafirActor } from '../storage/musafirDb';
import { MusafirTestingAndMonitoringView } from './MusafirTestingAndMonitoringView';

interface MusafirAuditPanelProps {
  outboxItems: MusafirOutboxItem[];
  auditLogs: MusafirAuditLogEntry[];
  syncing: boolean;
  isOnline: boolean;
  lastSyncSummary: MusafirSyncSummary | null;
  onSyncNow: () => void;
  providers?: MusafirProvider[];
  adminActor?: MusafirActor;
  onRecordsCleaned?: () => void | Promise<void>;
}

export function MusafirAuditPanel({
  outboxItems,
  auditLogs,
  syncing,
  isOnline,
  lastSyncSummary,
  onSyncNow,
  providers = [],
  adminActor,
  onRecordsCleaned,
}: MusafirAuditPanelProps) {
  const pendingCount = outboxItems.filter(
    (i) => i.status === 'pending' || i.status === 'failed',
  ).length;
  const conflictCount = outboxItems.filter((i) => i.status === 'conflict').length;

  return (
    <div dir="rtl" className="space-y-6">
      <MusafirTestingAndMonitoringView
        outboxItems={outboxItems}
        auditLogs={auditLogs}
        providers={providers}
        onSyncNow={onSyncNow}
        syncing={syncing}
        adminActor={adminActor}
        onRecordsCleaned={onRecordsCleaned}
      />

      {/* Outbox Header & Manual Sync Trigger */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
              <CloudUpload className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <span>طابور المزامنة المحلية (Outbox)</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
              <span>بانتظار الإرسال: <strong className="font-mono-tabular">{pendingCount}</strong></span>
              <span>·</span>
              <span className={conflictCount > 0 ? 'text-rose-700 dark:text-rose-400 font-bold' : ''}>
                تعارض سعة: <strong className="font-mono-tabular">{conflictCount}</strong>
              </span>
              <span>·</span>
              <span>{isOnline ? 'الشبكة متاحة' : 'وضع أوفلاين / طيران'}</span>
            </p>
          </div>

          <button
            type="button"
            disabled={syncing || pendingCount === 0}
            onClick={onSyncNow}
            className="min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 dark:bg-teal-600 dark:disabled:bg-slate-800 text-white disabled:text-slate-500 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed shrink-0"
          >
            {syncing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            <span>{syncing ? 'جارٍ المزامنة...' : 'مزامنة سحابية الآن'}</span>
          </button>
        </div>

        {lastSyncSummary && lastSyncSummary.messages.length > 0 && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200 space-y-1">
            {lastSyncSummary.messages.map((msg, idx) => (
              <p key={idx} className="flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{msg}</span>
              </p>
            ))}
          </div>
        )}

        {outboxItems.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            لا توجد عمليات في طابور المزامنة حالياً.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-100 dark:border-slate-800">
            {outboxItems.slice(0, 15).map((item) => (
              <div
                key={item.opId}
                className="p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className="font-mono-tabular font-bold text-slate-900 dark:text-white">
                      {item.opId}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-700 dark:text-slate-300">
                      {item.type === 'create_trip'
                        ? 'إنشاء ونشر رحلة'
                        : item.type === 'update_trip'
                          ? 'تعديل بيانات رحلة'
                          : item.type === 'toggle_trip_publication'
                            ? 'تغيير حالة نشر رحلة'
                            : item.type === 'archive_trip'
                              ? 'أرشفة وإيقاف نشر رحلة'
                              : item.type === 'delete_trip'
                                ? 'حذف رحلة بلا حجوزات'
                                : item.type === 'create_booking'
                                  ? 'إنشاء حجز'
                                  : item.type === 'cancel_booking'
                                    ? 'إلغاء / فك قفل'
                                    : item.type === 'update_booking_seats'
                                      ? 'تعديل مقاعد حجز قائم'
                                      : item.type === 'upload_document'
                                      ? 'رفع وثيقة مسافر'
                                      : item.type === 'sync_ledger_entry'
                                        ? 'رفع قيد دفتر حسابات'
                                        : item.type === 'send_inquiry_message'
                                          ? 'إرسال استفسار'
                                          : 'تحديث تسوية'}
                    </span>
                    {item.seatNumbers.length > 0 && (
                      <>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono-tabular text-slate-600 dark:text-slate-400">
                          {item.seatNumbers.join(', ')}
                        </span>
                      </>
                    )}
                  </div>
                  {item.lastError && (
                    <p className="text-rose-700 dark:text-rose-400 truncate">
                      {item.lastError}
                    </p>
                  )}
                </div>

                <span
                  className={`font-semibold shrink-0 ${
                    item.status === 'synced'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : item.status === 'conflict'
                        ? 'text-rose-700 dark:text-rose-400'
                        : item.status === 'failed'
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {OUTBOX_STATUS_LABELS[item.status]}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Chronological Audit Log */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
          <History className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          <span>سجل التدقيق المحلي (Audit Log)</span>
        </h3>

        {auditLogs.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            لم تُسجّل حركات تدقيق بعد. أي حجز أو إلغاء مركبة كاملة أو تعارض مزامنة يظهر هنا تلقائياً.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {auditLogs.slice(0, 25).map((entry) => (
              <div key={entry.id} className="py-2.5 text-xs space-y-0.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white">
                    {AUDIT_ACTION_LABELS[entry.action]}
                  </span>
                  <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                    {entry.createdAt.slice(0, 19).replace('T', ' ')}
                  </span>
                </div>
                <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                  {entry.summary}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  بواسطة: {entry.actorLabel}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
