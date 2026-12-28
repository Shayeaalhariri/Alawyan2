import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  Mic,
  MicOff,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { processAssistantTurn } from './intentPipeline';
import { assembleScopedContext, loadScopedContextSafely } from './rbacContextAssembler';
import {
  createSpeechRecognitionSession,
  isSttSupported,
  isTtsSupported,
  speakArabicText,
  stopArabicSpeech,
  type SpeechSessionController,
} from './speechUtils';
import type {
  AssistantChannel,
  AssistantMessage,
  AssistantSlotState,
  PendingConfirmationAction,
  RawAssistantContextInput,
  ScopedAssistantContext,
} from './types';

export interface MultimodalAssistantWidgetProps {
  contextInput: RawAssistantContextInput;
  contextLoader?: (signal: AbortSignal) => Promise<Partial<RawAssistantContextInput>>;
  onExecuteConfirmedAction?: (
    action: PendingConfirmationAction,
    signal: AbortSignal
  ) => Promise<{ ok: boolean; message: string }>;
  defaultOpen?: boolean;
}

const ACTION_TIMEOUT_MS = 10000;

function contextScopeLabelArabic(context: ScopedAssistantContext): string {
  if (context.role === 'admin') {
    return context.actorRole === 'super_admin' ? 'نطاق مدير النظام' : 'نطاق مشرف مصرّح';
  }
  if (context.role === 'driver') {
    return 'نطاق السائق';
  }
  return context.isAuthenticated ? 'نطاق الراكب' : 'نطاق الزائر';
}

function makeMessageId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function createWelcomeMessage(context: ScopedAssistantContext): AssistantMessage {
  const scopeText =
    context.role === 'passenger'
      ? 'أقدر أساعدك بحجز أو تجهيز مشوار، التسعيرة الرسمية المنشورة، توفر السائقين كأعداد عامة، ومتابعة رحلاتك وطلباتك فقط.'
      : context.role === 'driver'
      ? 'أقدر أساعدك بمتابعة حالة التوفر، تسعيرتك الافتراضية، طلباتك، وملخص رحلاتك الشخصية فقط.'
      : context.actorRole === 'super_admin'
      ? 'أقدر أعرض لك الإحصائيات التشغيلية وملخص التوجيه المسموح بهما لحساب مدير النظام.'
      : 'أقدر أعرض لك الإحصائيات وملخص التوجيه المسموح بهما لصلاحيات جلستك فقط.';

  return {
    id: makeMessageId('welcome'),
    sender: 'assistant',
    channel: 'text',
    title: `مساعد «على وين» — ${contextScopeLabelArabic(context)}`,
    text: `${scopeText} يمكنك الكتابة أو استخدام الميكروفون ومراجعة النص قبل الإرسال.`,
    groundedSourceNote: 'جميع الإجابات مرتبطة بنطاق حسابك النشط ولا يُنفّذ أي تعديل إلا بعد تأكيدك.',
    createdAt: new Date().toISOString(),
  };
}

export const MultimodalAssistantWidget: React.FC<MultimodalAssistantWidgetProps> = ({
  contextInput,
  contextLoader,
  onExecuteConfirmedAction,
  defaultOpen = false,
}) => {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [liveContext, setLiveContext] = useState<ScopedAssistantContext>(() =>
    assembleScopedContext(contextInput)
  );
  const [isRefreshingContext, setIsRefreshingContext] = useState(false);
  const [contextNotice, setContextNotice] = useState<string | null>(null);

  const [messages, setMessages] = useState<AssistantMessage[]>(() => [
    createWelcomeMessage(assembleScopedContext(contextInput)),
  ]);
  const [slots, setSlots] = useState<AssistantSlotState>({});

  const [draftText, setDraftText] = useState('');
  const [interimText, setInterimText] = useState('');
  const [lastInputChannel, setLastInputChannel] = useState<AssistantChannel>('text');
  const [isRecording, setIsRecording] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  const [isMuted, setIsMuted] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const sttRef = useRef<SpeechSessionController | null>(null);
  const actionAbortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const sttAvailable = useMemo(() => isSttSupported(), []);
  const ttsAvailable = useMemo(() => isTtsSupported(), []);

  // Re-assemble context strictly when inputs change
  useEffect(() => {
    const nextCtx = assembleScopedContext(contextInput);
    setLiveContext((prev) => {
      const prevActor = prev.role === 'admin' ? prev.actorRole : '';
      const nextActor = nextCtx.role === 'admin' ? nextCtx.actorRole : '';
      if (
        prev.role !== nextCtx.role ||
        prev.ownerUid !== nextCtx.ownerUid ||
        prev.isAuthenticated !== nextCtx.isAuthenticated ||
        prevActor !== nextActor
      ) {
        setMessages([createWelcomeMessage(nextCtx)]);
        setSlots({});
      }
      return nextCtx;
    });
  }, [contextInput]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isOpen]);

  // Cleanup active speech & pending abort controllers on unmount
  useEffect(() => {
    return () => {
      sttRef.current?.abort();
      actionAbortRef.current?.abort();
      stopArabicSpeech();
    };
  }, []);

  const handleRefreshContext = useCallback(async () => {
    if (!contextLoader) {
      setLiveContext(assembleScopedContext(contextInput));
      return;
    }
    setIsRefreshingContext(true);
    setContextNotice(null);
    const result = await loadScopedContextSafely(contextInput, contextLoader, 4500);
    setLiveContext(result.context);
    if (result.errorMessage) {
      setContextNotice(result.errorMessage);
    }
    setIsRefreshingContext(false);
  }, [contextInput, contextLoader]);

  const handleResetSession = useCallback(() => {
    sttRef.current?.abort();
    setIsRecording(false);
    setInterimText('');
    setDraftText('');
    setVoiceNotice(null);
    setContextNotice(null);
    stopArabicSpeech();
    setSpeakingMessageId(null);
    setSlots({});
    setMessages([createWelcomeMessage(liveContext)]);
  }, [liveContext]);

  const handleToggleRecording = useCallback(() => {
    setVoiceNotice(null);
    if (isRecording) {
      sttRef.current?.stop();
      setIsRecording(false);
      return;
    }

    if (!sttAvailable) {
      setVoiceNotice('المتصفح الحالي لا يدعم الإدخال الصوتي — يمكنك الكتابة مباشرة.');
      return;
    }

    stopArabicSpeech();
    setSpeakingMessageId(null);

    const controller = createSpeechRecognitionSession({
      primaryLang: 'ar-YE',
      fallbackLang: 'ar-SA',
      silenceTimeoutMs: 15000,
      maxTransientRetries: 1,
      onInterim: (text) => {
        setInterimText(text);
      },
      onFinal: (finalChunk) => {
        setInterimText('');
        setVoiceNotice(null);
        setDraftText((prev) => `${prev}${prev.trim() ? ' ' : ''}${finalChunk}`.trim());
        setLastInputChannel('voice');
      },
      onStatusChange: (status) => {
        if (status === 'retrying') {
          setVoiceNotice('جاري إعادة المحاولة الصوتية مرة واحدة بسبب هدوء أو ضعف مؤقت في الشبكة...');
        } else if (status === 'fallback_lang') {
          setVoiceNotice('تم التحويل تلقائياً إلى العربية (ar-SA) لتحسين التوافق.');
        } else {
          setVoiceNotice(null);
        }
      },
      onError: (friendlyMessage) => {
        setInterimText('');
        setIsRecording(false);
        setVoiceNotice(friendlyMessage);
      },
      onEnd: () => {
        setInterimText('');
        setIsRecording(false);
      },
    });

    sttRef.current = controller;
    const started = controller.start();
    setIsRecording(started);
  }, [isRecording, sttAvailable]);

  const handleSend = useCallback(() => {
    const combined = `${draftText} ${interimText}`.trim();
    if (!combined) return;

    if (isRecording) {
      sttRef.current?.stop();
      setIsRecording(false);
    }

    const channel: AssistantChannel = lastInputChannel === 'voice' ? 'voice' : 'text';
    const userMsg: AssistantMessage = {
      id: makeMessageId('usr'),
      sender: 'user',
      channel,
      text: combined,
      createdAt: new Date().toISOString(),
    };

    const output = processAssistantTurn({
      text: combined,
      channel,
      context: liveContext,
      slots,
    });

    const assistantMsg: AssistantMessage = {
      id: makeMessageId('ast'),
      sender: 'assistant',
      channel,
      title: output.title,
      text: output.replyText,
      bullets: output.bullets,
      clarifyingQuestion: output.clarifyingQuestion,
      groundedSourceNote: output.groundedSourceNote,
      pendingConfirmation: output.pendingConfirmation,
      confirmationStatus: output.pendingConfirmation ? 'pending' : undefined,
      createdAt: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setSlots(output.nextSlots);
    setDraftText('');
    setInterimText('');
    setLastInputChannel('text');
  }, [draftText, interimText, isRecording, lastInputChannel, liveContext, slots]);

  const handleToggleSpeak = useCallback(
    (msg: AssistantMessage) => {
      if (!ttsAvailable) return;
      if (speakingMessageId === msg.id) {
        stopArabicSpeech();
        setSpeakingMessageId(null);
        return;
      }
      if (isMuted) {
        setVoiceNotice('الصوت مكتوم حالياً — فعّل أيقونة السماعة للاستماع.');
        return;
      }

      const combined = [
        msg.title || '',
        msg.text,
        ...(msg.bullets || []),
        msg.clarifyingQuestion || '',
      ]
        .filter(Boolean)
        .join('. ');

      const started = speakArabicText(combined, {
        muted: isMuted,
        onStart: () => setSpeakingMessageId(msg.id),
        onEnd: () => setSpeakingMessageId(null),
        onError: () => setSpeakingMessageId(null),
      });
      if (!started) {
        setSpeakingMessageId(null);
      }
    },
    [isMuted, speakingMessageId, ttsAvailable]
  );

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (next) {
        stopArabicSpeech();
        setSpeakingMessageId(null);
      }
      return next;
    });
  }, []);

  const handleConfirmAction = useCallback(
    async (messageId: string, action: PendingConfirmationAction) => {
      if (!onExecuteConfirmedAction) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId ? { ...m, confirmationStatus: 'failed' } : m
          )
        );
        setMessages((prev) => [
          ...prev,
          {
            id: makeMessageId('ast_info'),
            sender: 'assistant',
            channel: 'text',
            title: 'التنفيذ المباشر غير مربوط',
            text: 'تم تسجيل تأكيدك، لكن موصل تنفيذ الإجراءات غير مرتبط بهذه النسخة المعزولة من المساعد.',
            createdAt: new Date().toISOString(),
          },
        ]);
        return;
      }

      actionAbortRef.current?.abort();
      const controller = new AbortController();
      actionAbortRef.current = controller;
      setBusyActionId(action.id);

      const timer = window.setTimeout(() => {
        controller.abort();
      }, ACTION_TIMEOUT_MS);

      try {
        const res = await onExecuteConfirmedAction(action, controller.signal);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, confirmationStatus: res.ok ? 'confirmed' : 'failed' }
              : m
          )
        );
        setMessages((prev) => [
          ...prev,
          {
            id: makeMessageId('ast_res'),
            sender: 'assistant',
            channel: 'text',
            title: res.ok ? 'تم تنفيذ الطلب' : 'تعذر تنفيذ الطلب',
            text: res.message,
            createdAt: new Date().toISOString(),
          },
        ]);
      } catch {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId ? { ...m, confirmationStatus: 'failed' } : m
          )
        );
        setMessages((prev) => [
          ...prev,
          {
            id: makeMessageId('ast_err'),
            sender: 'assistant',
            channel: 'text',
            title: 'انتهت المهلة أو تعذر التنفيذ',
            text: 'تعذر إكمال العملية في الوقت المحدد. يرجى المحاولة لاحقاً عند استقرار الاتصال.',
            createdAt: new Date().toISOString(),
          },
        ]);
      } finally {
        window.clearTimeout(timer);
        setBusyActionId(null);
      }
    },
    [onExecuteConfirmedAction]
  );

  const handleCancelAction = useCallback((messageId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, confirmationStatus: 'cancelled' } : m
      )
    );
    setMessages((prev) => [
      ...prev,
      {
        id: makeMessageId('ast_cnl'),
        sender: 'assistant',
        channel: 'text',
        text: 'تم إلغاء الإجراء ولن يُجرى أي تغيير على بياناتك.',
        createdAt: new Date().toISOString(),
      },
    ]);
  }, []);

  if (!isOpen) {
    const isVoiceActive = isRecording || Boolean(speakingMessageId);
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        dir="rtl"
        aria-label="مساعد على وين"
        title="مساعد على وين"
        className={`fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] left-4 z-50 flex h-12 w-12 items-center justify-center rounded-full bg-teal-800 text-white shadow-lg shadow-teal-950/25 transition hover:bg-teal-700 hover:shadow-xl focus:outline-none focus:ring-2 focus:ring-teal-500 active:scale-95 sm:h-14 sm:w-14 ${
          isVoiceActive
            ? 'ring-2 ring-teal-300 ring-offset-2 ring-offset-white dark:ring-offset-slate-900'
            : 'ring-1 ring-white/15'
        }`}
      >
        {isVoiceActive && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -inset-1 animate-ping rounded-full border-2 border-teal-400/75"
          />
        )}
        <Bot className="h-6 w-6 sm:h-7 sm:w-7" />
      </button>
    );
  }

  return (
    <section
      dir="rtl"
      aria-label="مساعد على وين الذكي"
      className="fixed bottom-4 left-4 z-50 flex h-[min(600px,82vh)] w-[min(400px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
    >
      {/* Header */}
      <header className="flex items-center justify-between gap-2 bg-teal-800 px-4 py-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15">
            <Bot className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold">مساعد «على وين»</h2>
            <p className="flex items-center gap-1 text-[11px] text-teal-100">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{contextScopeLabelArabic(liveContext)}</span>
              {!liveContext.isOnline && (
                <span className="mr-1 inline-flex items-center gap-0.5 text-amber-200">
                  <WifiOff className="h-3 w-3" />
                  <span>غير متصل</span>
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          {ttsAvailable && (
            <button
              type="button"
              onClick={handleToggleMute}
              title={isMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
              aria-label={isMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
              className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg hover:bg-white/15"
            >
              {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={handleRefreshContext}
            disabled={isRefreshingContext}
            title="تحديث البيانات"
            aria-label="تحديث البيانات"
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg hover:bg-white/15 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${isRefreshingContext ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleResetSession}
            title="محادثة جديدة"
            aria-label="محادثة جديدة"
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg hover:bg-white/15"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              sttRef.current?.abort();
              stopArabicSpeech();
              setSpeakingMessageId(null);
              setIsRecording(false);
              setIsOpen(false);
            }}
            title="إغلاق"
            aria-label="إغلاق المساعد"
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Non-blocking notices */}
      {(contextNotice || voiceNotice) && (
        <div className="space-y-1 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          {contextNotice && (
            <p className="flex items-start gap-1.5">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{contextNotice}</span>
            </p>
          )}
          {voiceNotice && (
            <p className="flex items-start gap-1.5">
              <MicOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{voiceNotice}</span>
            </p>
          )}
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50 px-3 py-3 dark:bg-slate-950">
        {messages.map((msg) => {
          const isUser = msg.sender === 'user';
          const isSpeaking = speakingMessageId === msg.id;

          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isUser ? 'items-start' : 'items-end'}`}
            >
              <div
                className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed shadow-sm ${
                  isUser
                    ? 'rounded-tr-sm bg-teal-800 text-white'
                    : 'rounded-tl-sm border border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100'
                }`}
              >
                {msg.title && !isUser && (
                  <p className="mb-1 text-xs font-bold text-teal-800 dark:text-teal-300">
                    {msg.title}
                  </p>
                )}

                <p className="whitespace-pre-wrap">{msg.text}</p>

                {msg.bullets && msg.bullets.length > 0 && (
                  <ul className="mt-2 list-disc space-y-1 pr-4 text-xs text-slate-700 dark:text-slate-200">
                    {msg.bullets.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                )}

                {msg.clarifyingQuestion && (
                  <p className="mt-2 rounded-lg bg-teal-50 px-2.5 py-1.5 text-xs font-medium text-teal-900 dark:bg-teal-900/30 dark:text-teal-200">
                    {msg.clarifyingQuestion}
                  </p>
                )}

                {/* Confirmation Gate Card */}
                {msg.pendingConfirmation && (
                  <div className="mt-2.5 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs text-slate-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-slate-100">
                    <p className="font-bold">{msg.pendingConfirmation.title}</p>
                    <p className="mt-1 text-slate-700 dark:text-slate-300">
                      {msg.pendingConfirmation.summary}
                    </p>
                    {msg.confirmationStatus === 'pending' ? (
                      <div className="mt-2.5 flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyActionId === msg.pendingConfirmation.id}
                          onClick={() =>
                            handleConfirmAction(msg.id, msg.pendingConfirmation!)
                          }
                          className="flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-lg bg-teal-800 px-3 font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>
                            {busyActionId === msg.pendingConfirmation.id
                              ? 'جارٍ التنفيذ...'
                              : 'تأكيد التنفيذ'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={busyActionId === msg.pendingConfirmation.id}
                          onClick={() => handleCancelAction(msg.id)}
                          className="flex min-h-[36px] items-center justify-center rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                        >
                          إلغاء
                        </button>
                      </div>
                    ) : (
                      <p className="mt-2 font-semibold text-teal-800 dark:text-teal-300">
                        {msg.confirmationStatus === 'confirmed'
                          ? 'تم تأكيد وتنفيذ الإجراء.'
                          : msg.confirmationStatus === 'cancelled'
                          ? 'تم إلغاء الإجراء.'
                          : 'لم يكتمل تنفيذ الإجراء.'}
                      </p>
                    )}
                  </div>
                )}

                {msg.groundedSourceNote && !isUser && (
                  <p className="mt-2 border-t border-slate-100 pt-1.5 text-[10px] text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    {msg.groundedSourceNote}
                  </p>
                )}

                {/* Per-message manual TTS playback control (zero auto-play) */}
                {!isUser && ttsAvailable && (
                  <div className="mt-1.5 flex items-center justify-end">
                    <button
                      type="button"
                      onClick={() => handleToggleSpeak(msg)}
                      className="inline-flex min-h-[28px] items-center gap-1 rounded-md px-2 text-[11px] font-medium text-teal-800 hover:bg-teal-50 dark:text-teal-300 dark:hover:bg-teal-900/30"
                    >
                      {isSpeaking ? (
                        <>
                          <Square className="h-3 w-3 fill-current" />
                          <span>إيقاف</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3 w-3" />
                          <span>استماع</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      {/* Input Area */}
      <footer className="border-t border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-900">
        {interimText && (
          <p className="mb-1.5 rounded-lg bg-teal-50 px-2.5 py-1 text-xs text-teal-800 dark:bg-teal-900/30 dark:text-teal-200">
            جارٍ الاستماع: {interimText}
          </p>
        )}
        <div className="flex items-end gap-2">
          <button
            type="button"
            onClick={handleToggleRecording}
            title={isRecording ? 'إيقاف التسجيل' : 'تحدث (إدخال صوتي)'}
            aria-label={isRecording ? 'إيقاف التسجيل الصوتي' : 'بدء الإدخال الصوتي'}
            className={`flex min-h-[42px] min-w-[42px] shrink-0 items-center justify-center rounded-xl transition ${
              isRecording
                ? 'bg-red-600 text-white hover:bg-red-700'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {isRecording ? <Square className="h-4 w-4 fill-current" /> : <Mic className="h-5 w-5" />}
          </button>

          <textarea
            rows={1}
            value={draftText}
            onChange={(e) => {
              setDraftText(e.target.value);
              setLastInputChannel('text');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="اكتب رسالتك أو اضغط الميكروفون وراجع النص قبل الإرسال..."
            className="max-h-24 min-h-[42px] flex-1 resize-none rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
          />

          <button
            type="button"
            onClick={handleSend}
            disabled={!draftText.trim() && !interimText.trim()}
            aria-label="إرسال الرسالة"
            className="flex min-h-[42px] min-w-[42px] shrink-0 items-center justify-center rounded-xl bg-teal-800 text-white transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </footer>
    </section>
  );
};
