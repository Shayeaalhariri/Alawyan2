import { AlertTriangle, Coins } from 'lucide-react';
import {
  COMMISSION_MODE_LABELS,
  type MusafirBooking,
  type MusafirTrip,
} from '../types/musafir';
import {
  calculateTripCommissionBreakdown,
  formatCommissionRuleLabel,
  formatCurrencyAmount,
  resolveCommissionSpec,
} from '../utils/musafirFinance';

interface MusafirTripCommissionBarProps {
  trip: MusafirTrip;
  bookings: MusafirBooking[];
}

export function MusafirTripCommissionBar({ trip, bookings }: MusafirTripCommissionBarProps) {
  const tripBookings = bookings.filter((b) => b.tripId === trip.id);
  const spec = resolveCommissionSpec(trip);
  const breakdown = calculateTripCommissionBreakdown(trip, tripBookings);

  return (
    <div
      dir="rtl"
      className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/90 p-2.5 space-y-2 text-[11px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200">
          <Coins className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
          <span>شريط العمولة</span>
          <span className="text-slate-400">·</span>
          <span className="text-teal-800 dark:text-teal-300 font-extrabold">
            {COMMISSION_MODE_LABELS[spec.mode]} ({formatCommissionRuleLabel(spec)})
          </span>
        </span>
        <span className="font-mono-tabular text-[10px] text-slate-500 dark:text-slate-400">
          مؤكد: {breakdown.confirmedBookingsCount} ({breakdown.walkInConfirmedCount} شباك)
        </span>
      </div>

      {breakdown.hasCurrencyMismatch && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-2 py-1 text-[10px] font-bold text-rose-800 dark:text-rose-200 flex items-center gap-1">
          <AlertTriangle className="w-3 h-3 shrink-0" />
          <span>تعارض عملة في إعداد العمولة الثابتة — تم إيقاف الاحتساب لمنع خلط العملات.</span>
        </div>
      )}

      <div className="grid grid-cols-3 gap-1.5">
        <div className="rounded-lg bg-slate-50 dark:bg-slate-800/70 px-2 py-1.5 border border-slate-100 dark:border-slate-800">
          <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
            تقديري ({breakdown.capacitySeats} مقعد)
          </div>
          <div className="font-mono-tabular font-extrabold text-slate-800 dark:text-slate-100 mt-0.5">
            {formatCurrencyAmount(breakdown.estimatedCommission, breakdown.currency)}
          </div>
        </div>

        <div className="rounded-lg bg-amber-50/70 dark:bg-amber-950/30 px-2 py-1.5 border border-amber-200/70 dark:border-amber-900/50">
          <div className="text-[10px] font-semibold text-amber-800 dark:text-amber-300">
            فعلي ({breakdown.confirmedSeatsCount} مقعد)
          </div>
          <div className="font-mono-tabular font-extrabold text-amber-900 dark:text-amber-200 mt-0.5">
            {formatCurrencyAmount(breakdown.actualCommission, breakdown.currency)}
          </div>
        </div>

        <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 px-2 py-1.5 border border-emerald-200/70 dark:border-emerald-900/50">
          <div className="text-[10px] font-semibold text-emerald-800 dark:text-emerald-300">
            صافي المكتب
          </div>
          <div className="font-mono-tabular font-extrabold text-emerald-900 dark:text-emerald-200 mt-0.5">
            {formatCurrencyAmount(breakdown.netOfficeAmount, breakdown.currency)}
          </div>
        </div>
      </div>

      {breakdown.currencyMismatchBookingsCount > 0 && (
        <p className="text-[10px] text-amber-700 dark:text-amber-300">
          ملاحظة: تم استبعاد {breakdown.currencyMismatchBookingsCount} حجز بعملة مختلفة عن عملة الرحلة ({breakdown.currency}).
        </p>
      )}
    </div>
  );
}
