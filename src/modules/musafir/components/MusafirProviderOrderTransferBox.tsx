import React, { useState } from 'react';
import { CheckCircle2, FileCheck2, Loader2, ReceiptText } from 'lucide-react';
import {
  BOOKING_PAYMENT_STATUS_LABELS,
  type MusafirBooking,
} from '../types/musafir';
import { confirmBookingPaymentTransfer, type MusafirActor } from '../storage/musafirDb';
import { MusafirPaymentCountdownBadge } from './MusafirPaymentCountdownBadge';

interface MusafirProviderOrderTransferBoxProps {
  booking: MusafirBooking;
  actor: MusafirActor;
  onUpdated: () => void;
  onNotify?: (text: string, tone?: 'info' | 'warning' | 'error') => void;
  onExpired?: () => void;
}

export function MusafirProviderOrderTransferBox({
  booking,
  actor,
  onUpdated,
  onNotify,
  onExpired,
}: MusafirProviderOrderTransferBoxProps) {
  const [confirming, setConfirming] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (booking.status !== 'awaiting_payment' && booking.status !== 'cancelled_payment_timeout') {
    return null;
  }

  if (booking.status === 'cancelled_payment_timeout') {
    return (
      <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 px-3 py-2 text-[11px] font-bold text-rose-900 dark:text-rose-200">
        أُلغي هذا الحجز تلقائياً لانتهاء مهلة التحويل المالي وتم تحرير المقاعد دون قيود مالية مكررة.
      </div>
    );
  }

  const paymentLabel =
    BOOKING_PAYMENT_STATUS_LABELS[booking.paymentStatus ?? 'awaiting_payment'];

  const handleConfirm = async () => {
    setConfirming(true);
    setErrorMsg(null);
    const res = await confirmBookingPaymentTransfer(booking.id, actor);
    setConfirming(false);
    if (res.ok) {
      onNotify?.(res.message, 'info');
      onUpdated();
    } else {
      setErrorMsg(res.message);
      onNotify?.(res.message, 'error');
    }
  };

  return (
    <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30 p-3 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-extrabold text-amber-950 dark:text-amber-100">
          تم الحجز مبدئياً — {paymentLabel}
        </div>
        <MusafirPaymentCountdownBadge
          deadlineAt={booking.paymentDeadlineAt}
          onExpired={onExpired}
        />
      </div>

      {(booking.transferReference || booking.transferReceipt) ? (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 px-3 py-2 space-y-1">
          {booking.transferReference && (
            <div className="flex items-center gap-1.5 text-slate-900 dark:text-white font-bold">
              <ReceiptText className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              <span>رقم الحوالة:</span>
              <span dir="ltr" className="font-mono-tabular">{booking.transferReference}</span>
            </div>
          )}
          {booking.transferReceipt && (
            <div className="flex items-center gap-1.5 text-[11px] text-emerald-800 dark:text-emerald-300 font-semibold">
              <FileCheck2 className="w-3.5 h-3.5" />
              <span>إيصال التحويل مرفق بأمان ({booking.transferReceipt.fileKey.slice(0, 32)}...)</span>
            </div>
          )}
        </div>
      ) : (
        <div className="text-[11px] text-amber-900/90 dark:text-amber-200/90">
          لم يُرسل الراكب بيانات التحويل المالي بعد. يمكنك انتظار الإشعار أو التأكيد اليدوي بعد التحقق البنكي.
        </div>
      )}

      {errorMsg && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/50 px-2.5 py-1.5 text-[11px] font-bold text-rose-800 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={confirming}
          onClick={() => void handleConfirm()}
          className="min-h-[38px] px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
        >
          {confirming ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5" />
          )}
          <span>{confirming ? 'جارٍ التأكيد...' : 'تأكيد التحويل المالي'}</span>
        </button>
      </div>
    </div>
  );
}
