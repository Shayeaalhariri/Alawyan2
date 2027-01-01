import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Lock,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldAlert,
  TicketCheck,
} from 'lucide-react';
import {
  doesTripBelongToProvider,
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
  type MusafirInquiryMessage,
  type MusafirInquiryThread,
  type MusafirProvider,
  type MusafirTrip,
  type RequiredDocumentType,
} from '../types/musafir';
import {
  buildProviderDocumentRequirementReply,
  filterThreadsForProvider,
  resolveEffectiveRequiredDocumentType,
} from '../utils/musafirInquiry';

interface MusafirProviderInquiriesViewProps {
  provider: MusafirProvider;
  trips: MusafirTrip[];
  threads: MusafirInquiryThread[];
  messages: MusafirInquiryMessage[];
  actor: MusafirActor;
  initialThreadId?: string;
  initialThreadNonce?: number;
  onRefresh: () => Promise<void> | void;
  onNotify: (msg: string, tone?: 'info' | 'error' | 'warning') => void;
}

const PROVIDER_QUICK_REPLIES = [
  'المقاعد متوفرة حالياً، يمكنك إتمام الحجز عبر زر الحجز في بطاقة الرحلة.',
  'نقطة الصعود من مكتب السفريات الرئيسي قبل موعد الانطلاق بـ 30 دقيقة.',
  'شحن الطرود متاح لهذه الرحلة وفق الوزن المحدد في تفاصيل الرحلة.',
];

export function MusafirProviderInquiriesView({
  provider,
  trips,
  threads,
  messages,
  actor,
  initialThreadId,
  initialThreadNonce,
  onRefresh,
  onNotify,
}: MusafirProviderInquiriesViewProps) {
  const providerTrips = useMemo(
    () => trips.filter((t) => doesTripBelongToProvider(t, provider)),
    [trips, provider],
  );
  const providerTripIds = useMemo(
    () => new Set(providerTrips.map((t) => t.id)),
    [providerTrips],
  );

  const isolatedThreads = useMemo(
    () => filterThreadsForProvider(threads, provider, providerTripIds),
    [threads, provider, providerTripIds],
  );

  const [selectedThreadId, setSelectedThreadId] = useState<string>(initialThreadId || '');

  useEffect(() => {
    if (initialThreadId) {
      setSelectedThreadId(initialThreadId);
    }
  }, [initialThreadId, initialThreadNonce]);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingSubmitKey, setPendingSubmitKey] = useState<string | null>(null);

  const activeThread = useMemo(() => {
    if (selectedThreadId) {
      const exact = isolatedThreads.find((t) => t.id === selectedThreadId);
      if (exact) return exact;
    }
    return isolatedThreads[0] ?? null;
  }, [isolatedThreads, selectedThreadId]);

  const linkedTrip = useMemo(
    () => (activeThread ? trips.find((t) => t.id === activeThread.tripId) ?? null : null),
    [trips, activeThread],
  );

  const activeEffectiveRequiredDoc = useMemo(
    () =>
      resolveEffectiveRequiredDocumentType(
        linkedTrip?.requiredDocumentType,
        linkedTrip?.tripScope === 'international' ? 'passport' : 'none',
        activeThread?.requiredDocumentType,
      ),
    [linkedTrip?.requiredDocumentType, linkedTrip?.tripScope, activeThread?.requiredDocumentType],
  );

  const [replyRequiredDocType, setReplyRequiredDocType] = useState<RequiredDocumentType>('none');

  useEffect(() => {
    setReplyRequiredDocType(activeEffectiveRequiredDoc);
  }, [activeThread?.id, activeEffectiveRequiredDoc]);

  const activeMessages = useMemo(() => {
    if (!activeThread) return [];
    return messages
      .filter((m) => m.threadId === activeThread.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [messages, activeThread]);

  useEffect(() => {
    if (!activeThread || activeThread.unreadByProviderCount <= 0) return;
    void markMusafirInquiryThreadRead(activeThread.id, 'provider', actor).then((res) => {
      if (res.ok) {
        void onRefresh();
      } else {
        setActionError(res.message);
      }
    });
  }, [activeThread, actor, onRefresh]);

  const isPendingLinkOrInactive = useMemo(() => {
    const isRealFb = isRealFirebaseProviderMode(provider.authLinkMode);
    const linkStatus = resolveProviderLinkStatus(provider);
    return (isRealFb && linkStatus === 'pending_link') || !provider.isActive;
  }, [provider]);

  const handleSendReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeThread || sending) return;
    setActionError(null);

    const stableMessageId =
      pendingSubmitKey ?? `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setPendingSubmitKey(stableMessageId);
    setSending(true);
    try {
      const matchedTrip = trips.find((t) => t.id === activeThread.tripId);
      const res = await sendMusafirInquiryMessage(
        {
          tripId: activeThread.tripId,
          providerId: provider.id,
          providerOwnerUid: provider.ownerUid,
          threadId: activeThread.id,
          messageId: stableMessageId,
          senderRole: 'provider',
          customerUid: activeThread.customerUid,
          customerName: activeThread.customerName,
          requiredDocumentType: replyRequiredDocType,
          text: replyText,
          tripSnapshot: matchedTrip,
        },
        actor,
      );

      if (!res.ok) {
        setActionError(res.message);
        onNotify(res.message, 'error');
        return;
      }

      setReplyText('');
      setPendingSubmitKey(null);
      if (res.cloudSynced) {
        onNotify('تم إرسال الرد على الاستفسار ومزامنته مع العميل.');
      } else {
        onNotify(
          res.cloudError
            ? `حُفظ الرد في Outbox: ${res.cloudError}`
            : 'تم حفظ الرد في طابور Outbox للمزامنة.',
          'warning',
        );
      }
      await onRefresh();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? `تعذّر إرسال الرد: ${err.message}`
          : 'حدث خطأ غير متوقع أثناء إرسال الرد. يرجى المحاولة مجدداً.';
      setActionError(msg);
      onNotify(msg, 'error');
    } finally {
      setSending(false);
    }
  };

  const handleRetryMessage = async (messageId: string) => {
    setRetryingId(messageId);
    try {
      const res = await retryUploadMusafirInquiryMessage(messageId, actor);
      onNotify(res.message, res.ok && res.cloudSynced ? 'info' : 'error');
      await onRefresh();
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Inquiry-Only Separation Policy Banner */}
      <div className="rounded-2xl border border-teal-200 dark:border-teal-900 bg-teal-50/75 dark:bg-teal-950/35 px-4 py-3 text-xs text-teal-950 dark:text-teal-200 flex items-start gap-2.5">
        <ShieldAlert className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-extrabold">
            استفسارات العملاء (معزولة تماماً عن الطلبات الواردة ودفتر الحسابات)
          </p>
          <p className="text-[11px] opacity-90">
            هذه المحادثات للرد على أسئلة العملاء قبل الحجز فقط؛ أرقام العملاء الكاملة تبقى محجوبة داخل الاستفسارات ولا يتم تثبيت أي حجز أو قيد مالي من هنا.
          </p>
        </div>
      </div>

      {/* Non-blocking warning for pending_link or isActive: false */}
      {isPendingLinkOrInactive && (
        <div
          role="status"
          className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2.5"
        >
          <Lock className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-extrabold">
              تنبيه حالة الحساب: {resolveProviderLinkStatus(provider) === 'pending_link' ? 'بانتظار الربط (pending_link)' : 'الحساب غير نشط (isActive: false)'}
            </p>
            <p className="text-[11px] opacity-90">
              تبقى جميع الاستفسارات مفتوحة للقراءة دون حجب، وعند محاولة الرد السحابي تُسجَّل حالة المزامنة في Outbox بوضوح.
            </p>
          </div>
        </div>
      )}

      {actionError && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 text-xs font-semibold text-rose-800 dark:text-rose-200">
          {actionError}
        </div>
      )}

      {isolatedThreads.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-2">
          <MessageSquare className="w-8 h-8 mx-auto text-slate-400" />
          <p className="text-sm font-bold text-slate-900 dark:text-white">
            لا توجد استفسارات واردة لهذا المزوّد حالياً
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            أي استفسار يرسله المسافر عبر زر «استفسار» في بطاقة الرحلة سيظهر هنا مستقلاً تماماً عن تبويب الطلبات الواردة.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-4">
          {/* Threads List */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden self-start">
            <div className="px-4 py-3 bg-slate-50/80 dark:bg-slate-800/50 text-xs font-extrabold text-slate-700 dark:text-slate-200 flex items-center justify-between">
              <span>المحادثات ({isolatedThreads.length})</span>
            </div>

            {isolatedThreads.map((th) => {
              const isSelected = activeThread?.id === th.id;
              return (
                <button
                  key={th.id}
                  type="button"
                  onClick={() => {
                    setActionError(null);
                    setSelectedThreadId(th.id);
                  }}
                  className={`w-full text-right p-3.5 space-y-1.5 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-teal-50/85 dark:bg-teal-950/40 border-r-4 border-teal-700 dark:border-teal-400'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                      {th.customerName}
                    </span>
                    {th.unreadByProviderCount > 0 && (
                      <span className="min-w-[20px] h-5 px-1.5 rounded-md bg-teal-700 text-white text-[10px] font-mono-tabular font-bold flex items-center justify-center shrink-0">
                        {th.unreadByProviderCount}
                      </span>
                    )}
                  </div>

                  <div className="text-[11px] text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      {th.routeSummary}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">{th.departureDate}</span>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                    {th.lastMessageText}
                  </p>

                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                    <span className="font-mono-tabular" dir="ltr">
                      {th.customerPhoneMasked || 'مقيّد'}
                    </span>
                    {th.convertedBookingId && (
                      <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-400">
                        <TicketCheck className="w-3 h-3" />
                        حجز مؤكد
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected Thread Detail & Reply */}
          {activeThread && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60 dark:bg-slate-800/40">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-slate-900 dark:text-white">
                    <span>{activeThread.customerName}</span>
                    <span className="text-xs font-mono-tabular font-semibold text-slate-500 dark:text-slate-400" dir="ltr">
                      ({activeThread.customerPhoneMasked || 'مقيّد وفق الخصوصية'})
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                    <span>{activeThread.routeSummary}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">
                      {activeThread.departureDate} ({activeThread.departureTime})
                    </span>
                    {!activeThread.convertedBookingId && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-700 dark:text-amber-400 font-semibold">
                          الرقم الكامل محجوب قبل تأكيد الحجز
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {activeEffectiveRequiredDoc !== 'none' && (
                    <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 text-[11px] font-bold text-amber-900 dark:text-amber-200">
                      مطلوب عند الحجز: {REQUIRED_DOCUMENT_TYPE_LABELS[activeEffectiveRequiredDoc]}
                    </div>
                  )}
                  {activeThread.convertedBookingId && (
                    <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 text-[11px] font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1">
                      <TicketCheck className="w-3.5 h-3.5" />
                      <span className="font-mono-tabular">{activeThread.convertedBookingId}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Message Timeline */}
              <div className="p-4 space-y-2.5 max-h-[380px] overflow-y-auto">
                {activeMessages.map((msg) => {
                  const isProvider = msg.senderRole === 'provider';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isProvider ? 'items-start' : 'items-end'}`}
                    >
                      <div
                        className={`max-w-[88%] rounded-2xl border px-3.5 py-2.5 space-y-1.5 ${
                          isProvider
                            ? 'bg-teal-50/75 dark:bg-teal-950/40 border-teal-200 dark:border-teal-900 text-slate-900 dark:text-slate-100'
                            : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="font-bold text-slate-700 dark:text-slate-300">
                            {isProvider ? `رد المكتب (${msg.senderLabel})` : msg.senderLabel}
                          </span>
                          <span className="font-mono-tabular">
                            {new Date(msg.createdAt).toLocaleTimeString('ar-YE', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>

                        {msg.requiredDocumentType && msg.requiredDocumentType !== 'none' && (
                          <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/40 px-2.5 py-1 text-[11px] font-bold text-amber-900 dark:text-amber-200">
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
                              <span>في طابور Outbox</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400 font-semibold">
                              <AlertCircle className="w-3 h-3 shrink-0" />
                              <span>فشل المزامنة: {msg.lastSyncError ?? 'خطأ مزامنة'}</span>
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
                              <span>إعادة الرفع</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Quick Replies + Required Document + Composer */}
              <form
                onSubmit={(e) => void handleSendReply(e)}
                className="border-t border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/60 dark:bg-slate-900/60"
              >
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2 items-end">
                  <div>
                    <label
                      htmlFor="provider-inquiry-required-doc"
                      className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      اشتراط مستند الهوية عند إتمام الحجز (يُرفع في نموذج الحجز المحمي فقط):
                    </label>
                    <select
                      id="provider-inquiry-required-doc"
                      value={replyRequiredDocType}
                      onChange={(e) => setReplyRequiredDocType(e.target.value as RequiredDocumentType)}
                      className="w-full min-h-[40px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-900 dark:text-white"
                    >
                      {(Object.keys(REQUIRED_DOCUMENT_TYPE_LABELS) as RequiredDocumentType[]).map((key) => (
                        <option key={key} value={key}>
                          {REQUIRED_DOCUMENT_TYPE_LABELS[key]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const targetDoc: RequiredDocumentType =
                        replyRequiredDocType === 'none' ? 'id_card' : replyRequiredDocType;
                      setReplyRequiredDocType(targetDoc);
                      setReplyText(buildProviderDocumentRequirementReply(targetDoc));
                    }}
                    className="min-h-[40px] px-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    قالب: تحديد المستند المطلوب
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {PROVIDER_QUICK_REPLIES.map((snippet, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setReplyText(snippet)}
                      className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:border-teal-400 cursor-pointer"
                    >
                      {snippet.slice(0, 34)}...
                    </button>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <textarea
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="اكتب رد المكتب / المزوّد على استفسار العميل..."
                    className="flex-1 min-h-[48px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs sm:text-sm text-slate-900 dark:text-white resize-none"
                  />
                  <button
                    type="submit"
                    disabled={sending || !replyText.trim()}
                    className="min-h-[44px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed shrink-0"
                  >
                    <Send className="w-4 h-4" />
                    <span>{sending ? 'جارٍ الإرسال...' : 'إرسال الرد'}</span>
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
