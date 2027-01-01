import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Lock,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldAlert,
  TicketCheck,
  X,
} from 'lucide-react';
import { getCityNameAr } from '../data/mockMusafirData';
import {
  isRealFirebaseProviderMode,
  resolveProviderLinkStatus,
} from '../storage/musafirAuth';
import {
  markMusafirInquiryThreadRead,
  retryUploadMusafirInquiryMessage,
  sendMusafirInquiryMessage,
  type MusafirActor,
} from '../storage/musafirDb';
import {
  REQUIRED_DOCUMENT_TYPE_LABELS,
  type InquiryTemplateId,
  type MusafirInquiryMessage,
  type MusafirInquiryThread,
  type MusafirTrip,
  type RequiredDocumentType,
} from '../types/musafir';
import {
  INQUIRY_QUICK_TEMPLATES,
  buildDeterministicInquiryThreadId,
  maskInquiryContactPhone,
  resolveEffectiveRequiredDocumentType,
} from '../utils/musafirInquiry';

interface MusafirInquiryModalProps {
  trip: MusafirTrip;
  currentUser: {
    uid: string;
    fullName: string;
    phone: string;
  };
  threads: MusafirInquiryThread[];
  messages: MusafirInquiryMessage[];
  isOnline: boolean;
  onClose: () => void;
  /** Navigation-only transition to MusafirBookingModal with linked inquiryThreadId & requiredDocumentType */
  onProceedToBooking: (
    trip: MusafirTrip,
    inquiryThreadId: string,
    requiredDocumentType: RequiredDocumentType,
  ) => void;
  onRefresh: () => Promise<void> | void;
  onNotify: (msg: string, tone?: 'info' | 'error' | 'warning') => void;
}

export function MusafirInquiryModal({
  trip,
  currentUser,
  threads,
  messages,
  isOnline,
  onClose,
  onProceedToBooking,
  onRefresh,
  onNotify,
}: MusafirInquiryModalProps) {
  const providerId = trip.providerId || trip.provider.id;
  const providerOwnerUid = trip.providerOwnerUid || trip.provider.ownerUid || '';

  const threadId = useMemo(
    () =>
      buildDeterministicInquiryThreadId({
        tripId: trip.id,
        providerId,
        customerUid: currentUser.uid || 'guest',
      }),
    [trip.id, providerId, currentUser.uid],
  );

  const activeThread = useMemo(
    () =>
      threads.find(
        (t) =>
          t.id === threadId ||
          (t.tripId === trip.id &&
            t.providerId === providerId &&
            t.customerUid === currentUser.uid),
      ) ?? null,
    [threads, threadId, trip.id, providerId, currentUser.uid],
  );

  const effectiveThreadId = activeThread?.id ?? threadId;

  const threadMessages = useMemo(
    () =>
      messages
        .filter((m) => m.threadId === effectiveThreadId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [messages, effectiveThreadId],
  );

  const customerActor: MusafirActor = useMemo(
    () => ({
      uid: currentUser.uid,
      label: currentUser.fullName || 'مسافر التطبيق',
      isAdmin: false,
    }),
    [currentUser.uid, currentUser.fullName],
  );

  const [draftText, setDraftText] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<InquiryTemplateId | undefined>(
    undefined,
  );
  const [sending, setSending] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingSubmitKey, setPendingSubmitKey] = useState<string | null>(null);

  useEffect(() => {
    if (activeThread && activeThread.unreadByCustomerCount > 0) {
      void markMusafirInquiryThreadRead(activeThread.id, 'customer', customerActor).then(
        (res) => {
          if (res.ok) {
            void onRefresh();
          }
        },
      );
    }
  }, [activeThread, customerActor, onRefresh]);

  const isProviderPendingOrInactive = useMemo(() => {
    const isRealFb = isRealFirebaseProviderMode(trip.provider.authLinkMode);
    const linkStatus = resolveProviderLinkStatus(trip.provider);
    return (isRealFb && linkStatus === 'pending_link') || !trip.provider.isActive;
  }, [trip.provider]);

  const effectiveRequiredDocumentType = useMemo(
    () =>
      resolveEffectiveRequiredDocumentType(
        trip.requiredDocumentType,
        trip.tripScope === 'international' ? 'passport' : 'none',
        activeThread?.requiredDocumentType,
      ),
    [trip.requiredDocumentType, trip.tripScope, activeThread?.requiredDocumentType],
  );

  const maskedProviderPhone = useMemo(() => {
    if (activeThread?.convertedBookingId) {
      return activeThread.providerPhoneMasked || maskInquiryContactPhone(trip.provider.phone, trip.provider);
    }
    return activeThread?.providerPhoneMasked || maskInquiryContactPhone(trip.provider.phone, trip.provider);
  }, [activeThread, trip.provider]);

  const handleSelectTemplate = (templateId: InquiryTemplateId, body: string) => {
    setSelectedTemplateId(templateId);
    setDraftText(body);
    setErrorMsg(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending) return;
    setErrorMsg(null);

    const stableMessageId =
      pendingSubmitKey ?? `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setPendingSubmitKey(stableMessageId);
    setSending(true);
    try {
      const res = await sendMusafirInquiryMessage(
        {
          tripId: trip.id,
          providerId,
          providerOwnerUid,
          threadId: effectiveThreadId,
          messageId: stableMessageId,
          senderRole: 'customer',
          customerUid: currentUser.uid,
          customerName: currentUser.fullName || 'مسافر',
          customerPhone: currentUser.phone,
          templateId: selectedTemplateId,
          text: draftText,
          tripSnapshot: trip,
        },
        customerActor,
      );

      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }

      setDraftText('');
      setSelectedTemplateId(undefined);
      setPendingSubmitKey(null);
      if (res.cloudSynced) {
        onNotify('تم إرسال استفسارك إلى المزوّد بنجاح.');
      } else {
        onNotify(
          res.cloudError
            ? `حُفظ الاستفسار في طابور Outbox: ${res.cloudError}`
            : 'تم حفظ الاستفسار في طابور Outbox للمزامنة التلقائية.',
          'warning',
        );
      }
      await onRefresh();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? `تعذّر إرسال الاستفسار: ${err.message}`
          : 'حدث خطأ غير متوقع أثناء إرسال الاستفسار. يرجى المحاولة مجدداً.';
      setErrorMsg(msg);
      onNotify(msg, 'error');
    } finally {
      setSending(false);
    }
  };

  const handleRetryMessage = async (messageId: string) => {
    setRetryingId(messageId);
    try {
      const res = await retryUploadMusafirInquiryMessage(messageId, customerActor);
      onNotify(res.message, res.ok && res.cloudSynced ? 'info' : 'error');
      await onRefresh();
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="دردشة الاستفسار قبل الحجز"
    >
      <div className="relative z-10 w-full sm:max-w-2xl max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5 shrink-0">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <MessageSquare className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
              <h3 className="font-display text-base font-extrabold text-slate-900 dark:text-white truncate">
                استفسار: {trip.provider.name}
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400">
              <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1">
                <span>{getCityNameAr(trip.originCityId)}</span>
                <ArrowLeft className="w-3.5 h-3.5 text-teal-600" />
                <span>{getCityNameAr(trip.destinationCityId)}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                {trip.departureDate} ({trip.departureTime})
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">
                هاتف المزوّد: {maskedProviderPhone}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة الاستفسار"
            className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Notices: Inquiry-only policy & pending_link/inactive */}
        <div className="px-5 pt-3 space-y-2 shrink-0">
          <div className="rounded-xl border border-teal-200 dark:border-teal-900 bg-teal-50/80 dark:bg-teal-950/35 px-3.5 py-2.5 text-xs text-teal-950 dark:text-teal-200 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-extrabold">
                تنويه مهم: هذه المحادثة للاستفسار فقط وليست لتأكيد الحجز أو التسوية المالية
              </p>
              <p className="text-[11px] opacity-90">
                يُمنع رفع صور الهوية أو الجواز داخل الدردشة؛ يتم إرفاق المستندات عبر المسار المحمي عند الضغط على «إتمام الحجز». الرقم الكامل يظل محجوباً لحين تأكيد الحجز.
              </p>
            </div>
          </div>

          {effectiveRequiredDocumentType !== 'none' && (
            <div
              role="status"
              className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/95 dark:bg-amber-950/45 px-3.5 py-2.5 text-xs font-extrabold text-amber-950 dark:text-amber-200 flex items-start gap-2"
            >
              <Lock className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
              <span>
                يشترط المزوّد إرفاق: {REQUIRED_DOCUMENT_TYPE_LABELS[effectiveRequiredDocumentType]} عند إتمام الحجز (عبر نموذج الحجز المحمي فقط).
              </span>
            </div>
          )}

          {isProviderPendingOrInactive && (
            <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 px-3.5 py-2 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2">
              <Lock className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
              <span>
                حساب المزوّد بانتظار الربط الكامل أو موقوف مؤقتاً — يمكنك القراءة أو حفظ استفسارك في طابور Outbox.
              </span>
            </div>
          )}

          {activeThread?.convertedBookingId && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/80 dark:bg-emerald-950/35 px-3.5 py-2 text-xs font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
              <TicketCheck className="w-4 h-4 shrink-0" />
              <span>
                تم تحويل هذا الاستفسار إلى الحجز رقم:{' '}
                <span className="font-mono-tabular">{activeThread.convertedBookingId}</span>
              </span>
            </div>
          )}
        </div>

        {/* Messages Thread */}
        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2.5 min-h-[190px]">
          {threadMessages.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 p-6 text-center space-y-1.5">
              <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                لم ترسل أي استفسار حول هذه الرحلة بعد
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                اختر أحد القوالب السريعة بالأسفل أو اكتب سؤالك للمكتب / السائق.
              </p>
            </div>
          ) : (
            threadMessages.map((msg) => {
              const isCustomer = msg.senderRole === 'customer';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isCustomer ? 'items-start' : 'items-end'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl border px-3.5 py-2.5 space-y-1.5 ${
                      isCustomer
                        ? 'bg-teal-50/70 dark:bg-teal-950/40 border-teal-200 dark:border-teal-900 text-slate-900 dark:text-slate-100'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-bold text-slate-700 dark:text-slate-300">
                        {isCustomer ? 'أنت' : msg.senderLabel}
                      </span>
                      <span className="font-mono-tabular">
                        {new Date(msg.createdAt).toLocaleTimeString('ar-YE', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>

                    {msg.requiredDocumentType && msg.requiredDocumentType !== 'none' && (
                      <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/85 dark:bg-amber-950/40 px-2.5 py-1 text-[11px] font-bold text-amber-900 dark:text-amber-200">
                        شرط إتمام الحجز: {REQUIRED_DOCUMENT_TYPE_LABELS[msg.requiredDocumentType]}
                      </div>
                    )}

                    <p className="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap">
                      {msg.text}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-700/70 text-[11px]">
                      {msg.syncState === 'synced' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>متزامن</span>
                        </span>
                      ) : msg.syncState === 'pending' ? (
                        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-semibold">
                          <Clock className="w-3 h-3" />
                          <span>في طابور Outbox {isOnline ? '' : '(أوفلاين)'}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400 font-semibold">
                          <AlertCircle className="w-3 h-3 shrink-0" />
                          <span>فشل المزامنة: {msg.lastSyncError ?? 'يرجى إعادة المحاولة'}</span>
                        </span>
                      )}

                      {msg.syncState !== 'synced' && (
                        <button
                          type="button"
                          disabled={retryingId === msg.messageId}
                          onClick={() => {
                            void handleRetryMessage(msg.messageId);
                          }}
                          className="inline-flex items-center gap-1 font-bold text-teal-700 dark:text-teal-300 hover:underline cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${retryingId === msg.messageId ? 'animate-spin' : ''}`}
                          />
                          <span>إعادة المحاولة</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Templates + Message Composer */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="relative z-10 pointer-events-auto border-t border-slate-200 dark:border-slate-800 px-5 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] space-y-3 bg-slate-50/70 dark:bg-slate-900/80 shrink-0"
        >
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs font-semibold text-rose-800 dark:text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* Quick Inquiry Templates */}
          <div className="space-y-1.5">
            <span className="block text-[11px] font-bold text-slate-600 dark:text-slate-400">
              قوالب استفسار سريعة:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {INQUIRY_QUICK_TEMPLATES.map((tpl) => {
                const isSelected = selectedTemplateId === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => handleSelectTemplate(tpl.id, tpl.body)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-teal-400'
                    }`}
                  >
                    {tpl.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <textarea
              rows={2}
              value={draftText}
              onChange={(e) => {
                setDraftText(e.target.value);
                if (!e.target.value.trim()) setSelectedTemplateId(undefined);
              }}
              placeholder="اكتب استفسارك للمزوّد (المقاعد، نقطة الصعود، شحن طرد...)"
              className="flex-1 min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs sm:text-sm text-slate-900 dark:text-white resize-none"
            />
            <button
              type="submit"
              disabled={sending || !draftText.trim()}
              className="min-h-[44px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed shrink-0"
            >
              <Send className="w-4 h-4" />
              <span>{sending ? 'جارٍ الإرسال...' : 'إرسال الاستفسار'}</span>
            </button>
          </div>

          {/* Navigation-only footer button to MusafirBookingModal */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              جاهز للحجز الفعلي؟ انتقل مباشرة إلى نموذج الحجز الرسمي:
            </span>
            <button
              type="button"
              onClick={() => onProceedToBooking(trip, effectiveThreadId, effectiveRequiredDocumentType)}
              className="min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              <TicketCheck className="w-4 h-4" />
              <span>إتمام الحجز</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
