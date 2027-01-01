import React, { useState } from 'react';
import { Building2, Copy, FileCheck2, Loader2, Send, UploadCloud } from 'lucide-react';
import {
  BOOKING_PAYMENT_STATUS_LABELS,
  type MusafirBankAccount,
  type MusafirBooking,
  type MusafirTravelDocumentMeta,
} from '../types/musafir';
import { submitBookingTransferDetails } from '../storage/musafirDb';
import { buildTravelDocumentFileKey, compressTravelDocumentImage } from '../utils/musafirDocuments';
import { MusafirPaymentCountdownBadge } from './MusafirPaymentCountdownBadge';

interface MusafirPassengerTransferCardProps {
  booking: MusafirBooking;
  fallbackBanks?: MusafirBankAccount[];
  currentUser: { uid: string; fullName: string };
  onSubmitted: () => void;
  onNotify?: (text: string, tone?: 'info' | 'warning' | 'error') => void;
  onExpired?: () => void;
}

export function MusafirPassengerTransferCard({
  booking,
  fallbackBanks,
  currentUser,
  onSubmitted,
  onNotify,
  onExpired,
}: MusafirPassengerTransferCardProps) {
  const [transferRef, setTransferRef] = useState(booking.transferReference ?? '');
  const [receiptMeta, setReceiptMeta] = useState<MusafirTravelDocumentMeta | undefined>(
    booking.transferReceipt,
  );
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  if (booking.status === 'cancelled_payment_timeout') {
    return (
      <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/35 px-3 py-2 text-xs font-bold text-rose-900 dark:text-rose-200">
        {booking.cancelledReason || 'أُلغي هذا الحجز تلقائياً لانتهاء مهلة التحويل المالي وتم تحرير المقاعد.'}
      </div>
    );
  }

  if (booking.status !== 'awaiting_payment') {
    return null;
  }

  const activeBanks = (
    booking.banksSnapshot && booking.banksSnapshot.length > 0
      ? booking.banksSnapshot
      : fallbackBanks ?? []
  ).filter((b) => b.isActive);

  const handleReceiptSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingReceipt(true);
    setFeedback(null);
    try {
      const compressed = await compressTravelDocumentImage(file);
      const ownerUid = booking.providerOwnerUid || booking.providerId || 'unlinked';
      const fileKey = buildTravelDocumentFileKey({
        ownerUid,
        bookingId: booking.id,
        type: 'id_card',
        mimeType: compressed.mimeType,
      });

      setReceiptMeta({
        type: 'id_card',
        fileKey,
        mimeType: compressed.mimeType,
        status: 'pending_upload',
        sizeBytes: compressed.sizeBytes,
        width: compressed.width,
        height: compressed.height,
        storageProvider: 'local_outbox',
        providerOwnerUid: ownerUid,
        uploaderUid: currentUser.uid,
        uploadedAt: new Date().toISOString(),
      });
      setFeedback({
        tone: 'ok',
        text: 'تم تجهيز إيصال التحويل عبر المسار المحمي (دون تخزين base64 داخل Firestore). اضغط «إرسال بيانات التحويل المالي» للإرسال.',
      });
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'تعذّر تجهيز صورة الإيصال.',
      });
    } finally {
      setUploadingReceipt(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    const res = await submitBookingTransferDetails(
      booking.id,
      {
        transferReference: transferRef,
        transferReceipt: receiptMeta,
      },
      {
        uid: currentUser.uid,
        label: currentUser.fullName || 'مسافر',
      },
    );
    setSubmitting(false);
    if (res.ok) {
      setFeedback({ tone: 'ok', text: res.message });
      onNotify?.(res.message, 'info');
      onSubmitted();
    } else {
      setFeedback({ tone: 'err', text: res.message });
      onNotify?.(res.message, 'error');
    }
  };

  return (
    <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/30 p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="text-xs font-extrabold text-amber-950 dark:text-amber-100">
            تم الحجز مبدئياً — بانتظار التحويل المالي
          </div>
          <div className="text-[11px] text-amber-900/90 dark:text-amber-200/90">
            الحالة: {BOOKING_PAYMENT_STATUS_LABELS[booking.paymentStatus ?? 'awaiting_payment']}
          </div>
        </div>
        <MusafirPaymentCountdownBadge
          deadlineAt={booking.paymentDeadlineAt}
          onExpired={onExpired}
        />
      </div>

      {/* Office Active Bank Accounts */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-slate-800 dark:text-slate-200">
          <Building2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-300" />
          <span>حسابات التحويل المفعّلة للمكتب:</span>
        </div>
        {activeBanks.length === 0 ? (
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
            لم يفعّل المكتب حساباً بنكياً بعد — يمكنك التواصل أو انتظار تحديث الحسابات.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {activeBanks.map((bank) => (
              <div
                key={bank.id}
                className="rounded-lg border border-teal-200 dark:border-teal-800 bg-white dark:bg-slate-900 px-3 py-2 space-y-0.5"
              >
                <div className="text-xs font-extrabold text-slate-900 dark:text-white">
                  {bank.bankName}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span dir="ltr" className="text-xs font-mono-tabular font-bold text-teal-800 dark:text-teal-300">
                    {bank.accountNumber}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(bank.accountNumber);
                      onNotify?.(`تم نسخ رقم حساب ${bank.bankName}.`, 'info');
                    }}
                    className="text-[10px] font-bold text-teal-700 dark:text-teal-300 flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>نسخ</span>
                  </button>
                </div>
                {bank.beneficiaryName && (
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    المستفيد: {bank.beneficiaryName}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Passenger Transfer Submission Form */}
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-2.5 pt-1 border-t border-amber-200/80 dark:border-amber-800/60">
        <div className="text-xs font-extrabold text-slate-900 dark:text-white">
          إرسال بيانات التحويل المالي
        </div>
        <input
          type="text"
          value={transferRef}
          onChange={(e) => setTransferRef(e.target.value)}
          placeholder="أدخل رقم الحوالة / المرجع البنكي"
          className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-900 dark:text-white"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="min-h-[38px] px-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer hover:border-teal-500">
            {uploadingReceipt ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : receiptMeta ? (
              <FileCheck2 className="w-3.5 h-3.5 text-emerald-700" />
            ) : (
              <UploadCloud className="w-3.5 h-3.5 text-teal-700" />
            )}
            <span>
              {uploadingReceipt
                ? 'جارٍ المعالجة...'
                : receiptMeta
                ? 'تم إرفاق الإيصال (تغيير)'
                : 'إرفاق صورة الإيصال (اختياري)'}
            </span>
            <input
              type="file"
              accept="image/*"
              onChange={(e) => void handleReceiptSelect(e)}
              className="hidden"
            />
          </label>

          <button
            type="submit"
            disabled={submitting || (!transferRef.trim() && !receiptMeta)}
            className="min-h-[40px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
          >
            {submitting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span>{submitting ? 'جارٍ الإرسال...' : 'إرسال بيانات التحويل المالي'}</span>
          </button>
        </div>

        {feedback && (
          <div
            role="status"
            className={`rounded-lg px-3 py-2 text-[11px] font-bold border ${
              feedback.tone === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </form>
    </div>
  );
}
