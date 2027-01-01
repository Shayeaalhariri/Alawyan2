import { AlertTriangle, Eye, EyeOff, RefreshCw } from 'lucide-react';

export interface MusafirBookingsSyncDiag {
  ok: boolean;
  fetchedCount: number;
  permissionDenied: boolean;
  offline: boolean;
  errorMessage?: string;
  source?: string;
  checkedAt?: string;
}

interface MusafirOrdersDiagnosticsNoticeProps {
  visibleCount: number;
  occupiedSeatsOnTrips: number;
  totalSeatsOnTrips: number;
  excludedByTripFilter: number;
  excludedByOwnerMismatch: number;
  bookingsSyncDiag?: MusafirBookingsSyncDiag | null;
  showingExcludedTemporarily: boolean;
  onToggleShowExcluded?: () => void;
  onClearTripFilter?: () => void;
  onRefresh: () => Promise<void> | void;
}

export function MusafirOrdersDiagnosticsNotice({
  visibleCount,
  occupiedSeatsOnTrips,
  totalSeatsOnTrips,
  excludedByTripFilter,
  excludedByOwnerMismatch,
  bookingsSyncDiag,
  showingExcludedTemporarily,
  onToggleShowExcluded,
  onClearTripFilter,
  onRefresh,
}: MusafirOrdersDiagnosticsNoticeProps) {
  const hasCloudIssue = Boolean(
    bookingsSyncDiag && !bookingsSyncDiag.ok && (bookingsSyncDiag.permissionDenied || bookingsSyncDiag.errorMessage),
  );
  const hasDiscrepancy =
    visibleCount === 0 &&
    (occupiedSeatsOnTrips > 0 ||
      excludedByTripFilter > 0 ||
      excludedByOwnerMismatch > 0 ||
      hasCloudIssue);

  if (!hasDiscrepancy && !showingExcludedTemporarily) {
    return null;
  }

  const reasons: string[] = [];
  if (excludedByTripFilter > 0) {
    reasons.push(
      `يوجد ${excludedByTripFilter} طلب مُستبعَد حالياً بسبب اختيار فلتر رحلة واحدة.`,
    );
  }
  if (excludedByOwnerMismatch > 0) {
    reasons.push(
      `يوجد ${excludedByOwnerMismatch} سجل مرتبط برحلة/معرّف المكتب لكن مستبعَد بسبب اختلاف providerOwnerUid.`,
    );
  }
  if (hasCloudIssue && bookingsSyncDiag) {
    reasons.push(
      bookingsSyncDiag.permissionDenied
        ? 'رفضت قواعد السحابة قراءة الحجوزات (PERMISSION_DENIED) — تأكد من تسجيل الدخول بحساب مالك المكتب المرتبط.'
        : bookingsSyncDiag.offline
          ? 'أنت غير متصل بالإنترنت — تُعرض السجلات المحلية فقط.'
          : `تعذّر تحديث الحجوزات من السحابة: ${bookingsSyncDiag.errorMessage || 'خطأ غير محدد'}`,
    );
  }
  if (occupiedSeatsOnTrips > 0 && visibleCount === 0 && reasons.length === 0) {
    reasons.push(
      `تظهر ${occupiedSeatsOnTrips} مقاعد محجوزة (متاح ${Math.max(0, totalSeatsOnTrips - occupiedSeatsOnTrips)}/${totalSeatsOnTrips}) بينما لم تصل وثائق الحجز المطابقة إلى هذه الجلسة بعد.`,
    );
  }

  const canToggleExcluded = excludedByOwnerMismatch > 0 || excludedByTripFilter > 0;

  return (
    <div
      role="status"
      className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 px-4 py-3 text-right space-y-2"
    >
      <div className="flex items-start gap-2 text-xs text-amber-950 dark:text-amber-200">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
        <div className="space-y-1 min-w-0 flex-1">
          <div className="font-extrabold">
            {showingExcludedTemporarily
              ? 'وضع التشخيص المؤقت مفعّل: يتم عرض السجلات المستبعدة للمراجعة فقط.'
              : 'تشخيص قائمة الطلبات الواردة'}
          </div>
          {reasons.length > 0 && (
            <p className="text-[11px] leading-relaxed text-amber-900/90 dark:text-amber-200/90">
              {reasons.join(' ')}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {excludedByTripFilter > 0 && onClearTripFilter && (
          <button
            type="button"
            onClick={onClearTripFilter}
            className="min-h-[34px] px-3 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold cursor-pointer"
          >
            عرض كل رحلات المكتب ({excludedByTripFilter})
          </button>
        )}

        {canToggleExcluded && onToggleShowExcluded && (
          <button
            type="button"
            onClick={onToggleShowExcluded}
            className="min-h-[34px] px-3 rounded-lg border border-amber-400 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {showingExcludedTemporarily ? (
              <>
                <EyeOff className="w-3.5 h-3.5" />
                إخفاء السجلات المستبعدة
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5" />
                إظهار الكل مؤقتاً ({excludedByOwnerMismatch + excludedByTripFilter})
              </>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            void onRefresh();
          }}
          className="min-h-[34px] px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          تحديث من السحابة
        </button>
      </div>
    </div>
  );
}
