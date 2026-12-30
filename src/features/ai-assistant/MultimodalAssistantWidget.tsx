import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ExternalLink,
  Hand,
  MessageSquareText,
  Mic,
  MicOff,
  RefreshCw,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { resolveSupportWhatsAppContacts } from '../manual-verification/supportContacts';
import { AssistantCardsList } from './AssistantCards';
import {
  buildPendingConfirmationFromTool,
  executeConfirmedAssistantAction,
  isProposalToolName,
  SUPPORTED_CONFIRMATION_ACTION_TYPES,
} from './confirmedActions';
import {
  extractRouteEntities,
  hasDriverOnboardingIntent,
  normalizeAssistantInput,
  processAssistantTurn,
} from './intentPipeline';
import {
  buildAudienceLabelAr,
  buildUnknownFallbackReply,
  buildWelcomeTextAr,
  formatFreshnessBadgeAr,
  getQuickPromptsForContext,
  resolveAssistantAudience,
  searchKnowledgeBase,
} from './knowledgeBase';
import type {
  AssistantLiveClientController,
  AssistantLiveConnectionState,
  AssistantToolCall,
} from './liveClient';
import {
  AlaWaynAssistantEmblem,
  LiveVoiceStage,
  type AssistantVisualVoiceState,
} from './LiveVoiceStage';
import { assembleScopedContext, loadScopedContextSafely } from './rbacContextAssembler';
import {
  executeAssistantReadTool,
  type AssistantCard,
  type AssistantReadToolRuntime,
} from './readOnlyTools';
import {
  clearUserAssistantSession,
  loadUserAssistantSession,
  purgeOtherUserAssistantSessions,
  saveUserAssistantSession,
} from './sessionStorage';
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
  readToolRuntime?: AssistantReadToolRuntime;
  getIdToken?: () => Promise<string | null>;
  contextLoader?: (signal: AbortSignal) => Promise<Partial<RawAssistantContextInput>>;
  onExecuteConfirmedAction?: (
    action: PendingConfirmationAction,
    signal: AbortSignal
  ) => Promise<{ ok: boolean; message: string }>;
  defaultOpen?: boolean;
}

type AssistantViewMode = 'chat' | 'live';

const ACTION_TIMEOUT_MS = 10000;

function contextScopeLabelArabic(context: ScopedAssistantContext): string {
  return buildAudienceLabelAr(context);
}

function makeMessageId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function createWelcomeMessage(
  context: ScopedAssistantContext,
  options?: { isOnline?: boolean; isFallbackMode?: boolean }
): AssistantMessage {
  const welcome = buildWelcomeTextAr(context, {
    isOnline: options?.isOnline ?? context.isOnline,
    isFallbackMode: options?.isFallbackMode ?? false,
  });

  const effectiveIsOnline = options?.isOnline ?? context.isOnline;
  return {
    id: makeMessageId('welcome'),
    sender: 'assistant',
    channel: 'text',
    title: welcome.title,
    text: welcome.text,
    bullets: welcome.bullets,
    groundedSourceNote: welcome.note,
    freshness: !effectiveIsOnline ? 'liveUnavailable' : 'localCache',
    createdAt: new Date().toISOString(),
  };
}

export const MultimodalAssistantWidget: React.FC<MultimodalAssistantWidgetProps> = ({
  contextInput,
  readToolRuntime,
  getIdToken,
  contextLoader,
  onExecuteConfirmedAction,
  defaultOpen = false,
}) => {
  const initialContext = useMemo(() => assembleScopedContext(contextInput), []);
  const initialSession = useMemo(
    () => loadUserAssistantSession(initialContext.ownerUid, initialContext.role),
    [initialContext.ownerUid, initialContext.role]
  );

  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [viewMode, setViewMode] = useState<AssistantViewMode>('chat');
  const [liveContext, setLiveContext] = useState<ScopedAssistantContext>(initialContext);
  const [isRefreshingContext, setIsRefreshingContext] = useState(false);
  const [contextNotice, setContextNotice] = useState<string | null>(null);

  const [messages, setMessages] = useState<AssistantMessage[]>(() =>
    initialSession?.messages ?? [
      createWelcomeMessage(initialContext, {
        isOnline: initialContext.isOnline,
        isFallbackMode: !getIdToken || !initialContext.isOnline,
      }),
    ]
  );
  const [slots, setSlots] = useState<AssistantSlotState>(() => initialSession?.slots ?? {});
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const [draftText, setDraftText] = useState('');
  const [interimText, setInterimText] = useState('');
  const [liveAssistantPreview, setLiveAssistantPreview] = useState('');
  const [lastInputChannel, setLastInputChannel] = useState<AssistantChannel>('text');
  const [isRecording, setIsRecording] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);

  const [isMuted, setIsMuted] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const [liveState, setLiveState] = useState<AssistantLiveConnectionState>('idle');
  const [liveServerAvailable, setLiveServerAvailable] = useState<boolean | null>(null);
  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const [inputAudioLevel, setInputAudioLevel] = useState(0);
  const [outputAudioLevel, setOutputAudioLevel] = useState(0);
  const [isFetchingCards, setIsFetchingCards] = useState(false);

  const sttRef = useRef<SpeechSessionController | null>(null);
  const liveClientRef = useRef<AssistantLiveClientController | null>(null);
  const runtimeRef = useRef<AssistantReadToolRuntime | undefined>(readToolRuntime);
  const getIdTokenRef = useRef(getIdToken);
  const activeLiveAstMsgIdRef = useRef<string | null>(null);
  const actionAbortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const activeScopeKeyRef = useRef<string>(
    `${initialContext.ownerUid || 'guest'}:${initialContext.role}`
  );

  useEffect(() => {
    runtimeRef.current = readToolRuntime;
  }, [readToolRuntime]);

  useEffect(() => {
    getIdTokenRef.current = getIdToken;
  }, [getIdToken]);

  const sttAvailable = useMemo(() => isSttSupported(), []);
  const ttsAvailable = useMemo(() => isTtsSupported(), []);
  const quickPrompts = useMemo(
    () => getQuickPromptsForContext(liveContext, slots.lastTopicId),
    [liveContext, slots.lastTopicId]
  );
  const [liveClientSupported, setLiveClientSupported] = useState<boolean>(false);
  const supportWhatsAppContacts = useMemo(() => resolveSupportWhatsAppContacts(), []);
  const primarySupportContact = useMemo(() => {
    const candidate = supportWhatsAppContacts[0];
    if (!candidate || typeof candidate.phone !== 'string') return null;
    const digits = candidate.phone.replace(/\D/g, '');
    return /^[0-9]{7,15}$/.test(digits) ? { ...candidate, phone: digits } : null;
  }, [supportWhatsAppContacts]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let cancelled = false;
    void import('./liveClient')
      .then((mod) => {
        if (!cancelled) {
          setLiveClientSupported(mod.isLiveAudioSupported());
        }
      })
      .catch(() => {
        if (!cancelled) setLiveClientSupported(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const effectiveOnline = liveContext.isOnline && isBrowserOnline;
  const isFallbackMode =
    !effectiveOnline ||
    !getIdToken ||
    !liveClientSupported ||
    liveServerAvailable === false;

  // Probe live WebSocket backend status when widget opens (automatic fallback detection)
  useEffect(() => {
    if (typeof window === 'undefined' || !isOpen || !effectiveOnline) return;
    let cancelled = false;
    void import('./liveClient')
      .then((mod) => mod.fetchAssistantLiveStatus())
      .then((status) => {
        if (cancelled) return;
        setLiveServerAvailable(Boolean(status?.ok && status.available));
      })
      .catch(() => {
        if (!cancelled) setLiveServerAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, effectiveOnline]);

  // Listen to browser online/offline transitions for graceful fallback
  useEffect(() => {
    const onOnline = () => {
      setIsBrowserOnline(true);
      setVoiceNotice((prev) =>
        prev && prev.includes('لا يوجد اتصال') ? null : prev
      );
    };
    const onOffline = () => {
      setIsBrowserOnline(false);
      liveClientRef.current?.stop();
      sttRef.current?.abort();
      stopArabicSpeech();
      activeLiveAstMsgIdRef.current = null;
      setLiveState('idle');
      setIsRecording(false);
      setSpeakingMessageId(null);
      setInputAudioLevel(0);
      setOutputAudioLevel(0);
      setVoiceNotice('انقطع الاتصال بالإنترنت — تم التحويل تلقائياً إلى الوضع النصي المحلي.');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Re-assemble context strictly when inputs change & isolate per-user session history
  useEffect(() => {
    const nextCtx = assembleScopedContext(contextInput);
    const nextScopeKey = `${nextCtx.ownerUid || 'guest'}:${nextCtx.role}`;
    setLiveContext((prev) => {
      const prevActor = prev.role === 'admin' ? prev.actorRole : '';
      const nextActor = nextCtx.role === 'admin' ? nextCtx.actorRole : '';
      const prevScopeKey = `${prev.ownerUid || 'guest'}:${prev.role}`;
      if (
        prev.role !== nextCtx.role ||
        prev.ownerUid !== nextCtx.ownerUid ||
        prev.isAuthenticated !== nextCtx.isAuthenticated ||
        prevActor !== nextActor ||
        prevScopeKey !== nextScopeKey
      ) {
        sttRef.current?.abort();
        liveClientRef.current?.stop();
        stopArabicSpeech();
        activeLiveAstMsgIdRef.current = null;
        setLiveState('idle');
        setIsRecording(false);
        setSpeakingMessageId(null);
        setInterimText('');
        setLiveAssistantPreview('');
        setDraftText('');
        setConfirmClearOpen(false);
        setInputAudioLevel(0);
        setOutputAudioLevel(0);

        purgeOtherUserAssistantSessions(nextCtx.ownerUid, nextCtx.role);
        const restored = loadUserAssistantSession(nextCtx.ownerUid, nextCtx.role);
        setMessages(restored?.messages ?? [createWelcomeMessage(nextCtx)]);
        setSlots(restored?.slots ?? {});
        activeScopeKeyRef.current = nextScopeKey;
      }
      return nextCtx;
    });
  }, [contextInput]);

  // Save current tab session strictly for the active user scope (never mixes accounts, zero audio)
  useEffect(() => {
    const currentKey = `${liveContext.ownerUid || 'guest'}:${liveContext.role}`;
    if (activeScopeKeyRef.current !== currentKey) return;
    saveUserAssistantSession(liveContext.ownerUid, liveContext.role, messages, slots);
  }, [liveContext.ownerUid, liveContext.role, messages, slots]);

  useEffect(() => {
    if (isOpen && viewMode === 'chat') {
      try {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      } catch {
        // ignore restricted WebView scroll API quirks
      }
    }
  }, [messages, isOpen, viewMode]);

  // Cleanup active speech, live socket & pending abort controllers on unmount
  useEffect(() => {
    return () => {
      sttRef.current?.abort();
      liveClientRef.current?.stop();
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

  const handleConfirmClearHistory = useCallback(() => {
    sttRef.current?.abort();
    liveClientRef.current?.stop();
    activeLiveAstMsgIdRef.current = null;
    stopArabicSpeech();
    setLiveState('idle');
    setIsRecording(false);
    setSpeakingMessageId(null);
    setInterimText('');
    setLiveAssistantPreview('');
    setDraftText('');
    setVoiceNotice(null);
    setContextNotice(null);
    setInputAudioLevel(0);
    setOutputAudioLevel(0);
    setConfirmClearOpen(false);
    setSlots({});
    clearUserAssistantSession(liveContext.ownerUid, liveContext.role);
    setMessages([
      createWelcomeMessage(liveContext, {
        isOnline: effectiveOnline,
        isFallbackMode,
      }),
    ]);
  }, [effectiveOnline, isFallbackMode, liveContext]);

  const stopAllVoiceActivity = useCallback(() => {
    sttRef.current?.abort();
    liveClientRef.current?.stop();
    activeLiveAstMsgIdRef.current = null;
    stopArabicSpeech();
    setLiveState('idle');
    setIsRecording(false);
    setSpeakingMessageId(null);
    setInterimText('');
    setLiveAssistantPreview('');
    setInputAudioLevel(0);
    setOutputAudioLevel(0);
  }, []);

  const startFallbackStt = useCallback(() => {
    if (!sttAvailable) {
      setVoiceNotice('المتصفح الحالي لا يدعم الإملاء الصوتي — يمكنك الكتابة مباشرة بسهولة.');
      return;
    }
    stopArabicSpeech();
    setSpeakingMessageId(null);
    setVoiceNotice(null);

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
          setVoiceNotice('جارٍ إعادة المحاولة الصوتية مرة واحدة لتحسين الالتقاط...');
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
  }, [sttAvailable]);

  const handleToggleFallbackRecording = useCallback(() => {
    setVoiceNotice(null);
    if (isRecording) {
      sttRef.current?.stop();
      setIsRecording(false);
      return;
    }
    startFallbackStt();
  }, [isRecording, startFallbackStt]);

  const handleStartOrToggleLiveSession = useCallback(async () => {
    setVoiceNotice(null);

    if (liveClientRef.current?.isActive()) {
      liveClientRef.current.stop();
      activeLiveAstMsgIdRef.current = null;
      setLiveState('idle');
      setInputAudioLevel(0);
      setOutputAudioLevel(0);
      setLiveAssistantPreview('');
      return;
    }

    if (!effectiveOnline) {
      setVoiceNotice('لا يوجد اتصال بالإنترنت — تم التحويل تلقائياً إلى الوضع النصي المحلي.');
      setViewMode('chat');
      return;
    }

    if (!getIdTokenRef.current || !liveClientSupported || liveServerAvailable === false) {
      if (!sttAvailable) {
        setViewMode('chat');
        setVoiceNotice(
          !getIdTokenRef.current
            ? 'البث الصوتي المباشر يتطلب تسجيل الدخول، والمتصفح لا يدعم الإملاء الصوتي — يمكنك الكتابة مباشرة أدناه.'
            : 'البث الصوتي المباشر غير متاح على هذه الاستضافة الساكنة، والمتصفح لا يدعم الإملاء الصوتي — يمكنك الكتابة واستخدام الأدوات المحلية مباشرة.'
        );
        return;
      }
      setVoiceNotice(
        !getIdTokenRef.current
          ? 'الجلسة الصوتية المباشرة تتطلب تسجيل الدخول — يمكنك الكتابة أو استخدام الإملاء الصوتي.'
          : 'البث الصوتي المباشر غير متاح على هذه الاستضافة الساكنة — تم تفعيل الإملاء الصوتي والكتابة تلقائياً.'
      );
      startFallbackStt();
      return;
    }

    sttRef.current?.abort();
    setIsRecording(false);
    stopArabicSpeech();
    setSpeakingMessageId(null);
    setLiveAssistantPreview('');

    if (typeof window === 'undefined') return;
    let createLiveClient: typeof import('./liveClient')['createAssistantLiveClient'];
    let checkLiveStatus: typeof import('./liveClient')['fetchAssistantLiveStatus'];
    try {
      const mod = await import('./liveClient');
      createLiveClient = mod.createAssistantLiveClient;
      checkLiveStatus = mod.fetchAssistantLiveStatus;
    } catch {
      setLiveServerAvailable(false);
      setViewMode('chat');
      setVoiceNotice('تعذر تحميل وحدة الصوت المباشر — تم التحويل تلقائياً إلى الوضع الكتابي والأدوات المحلية.');
      if (sttAvailable) startFallbackStt();
      return;
    }

    // If status has not yet been confirmed, probe with strict Content-Type JSON check first
    // so Cloudflare SPA HTML 200 responses switch cleanly to Fallback without socket errors.
    if (liveServerAvailable === null) {
      const status = await checkLiveStatus();
      if (!status?.ok || !status.available) {
        setLiveServerAvailable(false);
        setViewMode('chat');
        setVoiceNotice(
          sttAvailable
            ? 'البث الصوتي المباشر غير متاح على هذه الاستضافة الساكنة — يمكنك الكتابة أو الإملاء الصوتي مباشرة.'
            : 'البث الصوتي المباشر غير متاح على هذه الاستضافة الساكنة — تم تفعيل وضع الكتابة والأدوات المحلية.'
        );
        if (sttAvailable) startFallbackStt();
        return;
      }
      setLiveServerAvailable(true);
    }

    const client = createLiveClient({
      getIdToken: () => getIdTokenRef.current?.() ?? Promise.resolve(null),
      getContextHints: () => ({
        activeSection: runtimeRef.current?.activeSection,
        userAreaName: runtimeRef.current?.myDriverRecord?.areaName || undefined,
        hasLocation: Boolean(runtimeRef.current?.currentUser?.uid),
      }),
      onStateChange: (nextState) => {
        setLiveState(nextState);
      },
      onAudioLevel: (lvl) => {
        setInputAudioLevel(lvl);
      },
      onOutputAudioLevel: (lvl) => {
        setOutputAudioLevel(lvl);
      },
      onReady: () => {
        setLiveServerAvailable(true);
        setVoiceNotice(null);
      },
      onInputTranscript: (chunk) => {
        setInterimText((prev) => `${prev}${prev ? ' ' : ''}${chunk}`.trim());
      },
      onOutputTranscript: (chunk) => {
        if (!chunk.trim()) return;
        setLiveAssistantPreview((prev) => `${prev}${prev ? ' ' : ''}${chunk}`.trim());
        setMessages((prev) => {
          const targetId = activeLiveAstMsgIdRef.current;
          if (targetId && prev.some((m) => m.id === targetId)) {
            return prev.map((m) =>
              m.id === targetId
                ? { ...m, text: `${m.text}${m.text ? ' ' : ''}${chunk}`.trim() }
                : m
            );
          }
          const newId = makeMessageId('ast_live');
          activeLiveAstMsgIdRef.current = newId;
          return [
            ...prev,
            {
              id: newId,
              sender: 'assistant',
              channel: 'voice',
              title: 'مساعد «على وين» المباشر',
              text: chunk.trim(),
              createdAt: new Date().toISOString(),
            },
          ];
        });
      },
      onToolCall: (calls: AssistantToolCall[]) => {
        const currentRuntime = runtimeRef.current;
        if (!currentRuntime) return;
        setIsFetchingCards(true);
        void (async () => {
          try {
            const collectedCards: AssistantCard[] = [];
            const collectedNotes: string[] = [];
            const collectedConfirmations: PendingConfirmationAction[] = [];

            const responses = await Promise.all(
              calls.map(async (call) => {
                if (isProposalToolName(call.name)) {
                  const prop = await buildPendingConfirmationFromTool(
                    call.name,
                    call.args,
                    currentRuntime
                  );
                  if (prop.pendingConfirmation) {
                    collectedConfirmations.push(prop.pendingConfirmation);
                  }
                  if (prop.groundedSourceNote) collectedNotes.push(prop.groundedSourceNote);
                  return {
                    id: call.id,
                    name: call.name,
                    response: prop.summaryForModel,
                  };
                }

                const res = await executeAssistantReadTool(call.name, call.args, currentRuntime);
                if (res.cards.length > 0) collectedCards.push(...res.cards);
                if (res.groundedSourceNote) collectedNotes.push(res.groundedSourceNote);
                return {
                  id: call.id,
                  name: call.name,
                  response: res.summaryForModel,
                };
              })
            );

            if (collectedConfirmations.length > 0) {
              setMessages((prev) => [
                ...prev,
                ...collectedConfirmations.map((action) => ({
                  id: makeMessageId('ast_cfm'),
                  sender: 'assistant' as const,
                  channel: 'voice' as const,
                  title: action.title,
                  text: 'يرجى مراجعة التفاصيل أدناه والضغط على «تأكيد التنفيذ» لإتمام العملية، أو «إلغاء» للتراجع.',
                  pendingConfirmation: action,
                  confirmationStatus: 'pending' as const,
                  groundedSourceNote: 'لن يُنفّذ أي تغيير في قاعدة البيانات إلا بعد تأكيدك الصريح.',
                  createdAt: new Date().toISOString(),
                })),
              ]);
              activeLiveAstMsgIdRef.current = null;
              setViewMode('chat');
            }

            if (collectedCards.length > 0) {
              setMessages((prev) => {
                const targetId = activeLiveAstMsgIdRef.current;
                if (targetId && prev.some((m) => m.id === targetId)) {
                  return prev.map((m) =>
                    m.id === targetId
                      ? {
                          ...m,
                          cards: [...(m.cards || []), ...collectedCards].slice(0, 8),
                          groundedSourceNote: collectedNotes[0] || m.groundedSourceNote,
                        }
                      : m
                  );
                }
                const newId = makeMessageId('ast_live');
                activeLiveAstMsgIdRef.current = newId;
                return [
                  ...prev,
                  {
                    id: newId,
                    sender: 'assistant',
                    channel: 'voice',
                    title: 'نتائج مباشرة من «على وين»',
                    text: '',
                    cards: collectedCards.slice(0, 8),
                    groundedSourceNote: collectedNotes[0],
                    createdAt: new Date().toISOString(),
                  },
                ];
              });
            }

            liveClientRef.current?.sendToolResponse(responses);
          } finally {
            setIsFetchingCards(false);
          }
        })();
      },
      onInterrupted: () => {
        activeLiveAstMsgIdRef.current = null;
        setOutputAudioLevel(0);
        setLiveAssistantPreview('');
      },
      onTurnComplete: () => {
        setInterimText('');
        activeLiveAstMsgIdRef.current = null;
        setOutputAudioLevel(0);
      },
      onError: (msg, code) => {
        setVoiceNotice(msg);
        if (code === 'ws_open_failed' || code === 'socket_error' || code === 'offline') {
          setLiveServerAvailable(false);
        }
      },
      onClosed: (_reason, msg) => {
        setInterimText('');
        setInputAudioLevel(0);
        setOutputAudioLevel(0);
        activeLiveAstMsgIdRef.current = null;
        if (msg) setVoiceNotice(msg);
      },
    });

    liveClientRef.current = client;
    await client.start({ enableMic: true });
  }, [effectiveOnline, liveClientSupported, liveServerAvailable, startFallbackStt]);

  const handleInterruptLive = useCallback(() => {
    liveClientRef.current?.interrupt();
    setOutputAudioLevel(0);
    setLiveAssistantPreview('');
    activeLiveAstMsgIdRef.current = null;
  }, []);

  const handlePrimaryOrbPress = useCallback(() => {
    if (liveState === 'speaking') {
      handleInterruptLive();
      return;
    }
    if (isRecording) {
      sttRef.current?.stop();
      setIsRecording(false);
      return;
    }
    if (liveState === 'connecting' || liveState === 'listening') {
      stopAllVoiceActivity();
      return;
    }
    if (isFallbackMode) {
      handleToggleFallbackRecording();
      return;
    }
    void handleStartOrToggleLiveSession();
  }, [
    handleInterruptLive,
    handleStartOrToggleLiveSession,
    handleToggleFallbackRecording,
    isFallbackMode,
    isRecording,
    liveState,
    stopAllVoiceActivity,
  ]);

  const handleSend = useCallback((overrideText?: string) => {
    const combined =
      typeof overrideText === 'string'
        ? overrideText.trim()
        : `${draftText} ${interimText}`.trim();
    if (!combined) return;

    if (isRecording) {
      sttRef.current?.stop();
      setIsRecording(false);
    }

    const channel: AssistantChannel =
      typeof overrideText === 'string' ? 'text' : lastInputChannel === 'voice' ? 'voice' : 'text';
    const userMsg: AssistantMessage = {
      id: makeMessageId('usr'),
      sender: 'user',
      channel,
      text: combined,
      createdAt: new Date().toISOString(),
    };

    if (liveClientRef.current?.isActive()) {
      const sentLive = liveClientRef.current.sendText(combined);
      if (sentLive) {
        setMessages((prev) => [...prev, userMsg]);
        setDraftText('');
        setInterimText('');
        setLastInputChannel('text');
        return;
      }
      // Socket closed or not OPEN during race window: stop stale live client and process locally
      liveClientRef.current.stop();
      setLiveState('idle');
      setLiveServerAvailable(false);
    }

    const norm = normalizeAssistantInput(combined);
    const runtime = runtimeRef.current;

    const runLocalTurn = (fallbackNote?: string) => {
      try {
        const output = processAssistantTurn({
          text: combined,
          channel,
          context: liveContext,
          slots,
        });

        const safePendingConfirmation =
          output.pendingConfirmation &&
          SUPPORTED_CONFIRMATION_ACTION_TYPES.has(output.pendingConfirmation.type)
            ? output.pendingConfirmation
            : undefined;

        const isStaticLimitFallback =
          output.intent === 'unknown_or_unavailable' &&
          (liveServerAvailable === false || !effectiveOnline) &&
          !output.clarifyingQuestion;

        const fallbackReply = isStaticLimitFallback
          ? buildUnknownFallbackReply(liveContext, {
              isOnline: effectiveOnline,
              isFallbackMode: liveServerAvailable === false || isFallbackMode,
            })
          : null;

        const baseReply = fallbackReply ? fallbackReply.replyText : output.replyText;

        const replyText = fallbackNote
          ? `تنبيه نقص البيانات: ${fallbackNote}\n${baseReply}`
          : baseReply;

        const resolvedFreshness = fallbackNote
          ? 'liveUnavailable'
          : fallbackReply?.freshness ||
            output.freshness ||
            (!effectiveOnline ? 'liveUnavailable' : 'localCache');

        const assistantMsg: AssistantMessage = {
          id: makeMessageId('ast'),
          sender: 'assistant',
          channel,
          title: fallbackReply ? fallbackReply.title : output.title,
          text: replyText,
          bullets: fallbackReply ? fallbackReply.bullets : output.bullets,
          cards: output.cards,
          clarifyingQuestion: output.clarifyingQuestion,
          groundedSourceNote:
            fallbackNote ||
            (fallbackReply ? fallbackReply.groundedSourceNote : output.groundedSourceNote),
          freshness: resolvedFreshness,
          pendingConfirmation: safePendingConfirmation,
          confirmationStatus: safePendingConfirmation ? 'pending' : undefined,
          createdAt: new Date().toISOString(),
        };

        setMessages((prev) => [...prev, assistantMsg]);
        setSlots(output.nextSlots);
        if (output.intent === 'clear_history' && /(امسح|حذف|مسح).*(سجل|محادثه)/.test(norm)) {
          setConfirmClearOpen(true);
        }
      } catch {
        setMessages((prev) => [
          ...prev,
          {
            id: makeMessageId('ast_err'),
            sender: 'assistant',
            channel,
            title: 'تعذر معالجة الرسالة',
            text: 'حدث خطأ محلي أثناء قراءة طلبك. أعد صياغة السؤال باختصار (مثل: «الأسعار من كريتر للمنصورة» أو «احجز لي من المعلا إلى خور مكسر»).',
            freshness: 'localCache',
            createdAt: new Date().toISOString(),
          },
        ]);
      }
    };

    const isGuideOrKnowledgeQuery = (): boolean => {
      if (hasDriverOnboardingIntent(norm)) {
        return true;
      }
      if (
        /(كيف|شرح|ما هي|ايش هي|ما هو|ماهو|ماذا تعرف|ما تعرف|ايش تعرف|وش تعرف|ما صلاحياتي|ايش صلاحياتي|وش صلاحياتي|صلاحياتي|مزايا|طريقه|دليل|في اي مكان|باي مكان|بطاقه تاكيد|بطاقات التاكيد|مسح السجل|امسح السجل|حذف السجل|اوفلاين|دون انترنت|بدون انترنت|بدون نت|دون نت|indexeddb|توثيق|تقديم ك(?:سايق|سائق)|انضمام ك(?:سايق|سائق)|شروط التقديم|شروط الانضمام|شروط ال(?:سايق|سائق)|المستندات المطلوبه|الاوراق المطلوبه|حاله التوثيق|اضيف نفسي|اضف نفسي|اضافه نفسي|اسجل كابتن|اسجل ك(?:سايق|سائق)|احول حسابي|اصير (?:سايق|سائق)|على خط السير|خط السير|مخطط المقاعد|الحجز الذري|طلب راكب مرجعي|نشر خط سير|تقييم المشوار|تقييم ال(?:سايق|سائق)|اشتراك ال(?:سايق|سائق)|الاشتراك الشهري|فتره تجريبيه|حسابي|توثيق الواتساب|تثبيت التطبيق|حزمه ال(?:خرايط|خرائط)|سياسه الاستخدام|لوحه القياده|سجل التدقيق|وين المحادث|اين المحادث|وين الاشعار|اين الاشعار|وين الشكاوي|اين الشكاوي|وين خريطه|اين خريطه|وين التقييم|اين التقييم|والعوده|والرجعه|موضوع جديد|ابدا من جديد|مقعدين|راكبين|كم يصير|بكم يصير)/.test(
          norm
        )
      ) {
        return true;
      }
      const hasExplicitAction =
        /(احجز لي|احجز مقعد|الغاء|الغي|كنسل|خليني متاح|خليني مشغول|خليني غير متصل|عدل سعري|غير سعري|اقبل الطلب|ارفض الطلب|علم الاشعارات)/.test(
          norm
        );
      if (hasExplicitAction) return false;
      const kbHits = searchKnowledgeBase(
        norm,
        resolveAssistantAudience(liveContext),
        slots.frame,
        normalizeAssistantInput
      );
      const topHit = kbHits[0];
      if (!topHit) return false;
      if (
        [
          'driver_apply',
          'driver_verification_docs',
          'driver_verification_status',
          'driver_subscription',
          'shared_routes_live',
          'trip_ratings',
          'account_profile_auth',
          'admin_workspace',
          'offline_first',
          'confirmations',
          'clear_history',
          'capabilities_overview',
        ].includes(topHit.entry.id)
      ) {
        return topHit.score >= 44;
      }
      if (/(هل يوجد|هل فيه|يوجد باص|كم السعر|بكم|متاحين|اقرب)/.test(norm)) {
        return false;
      }
      return topHit.score >= 62;
    };

    const pickProposalTool = (): { name: string; args: Record<string, unknown> } | null => {
      if (!runtime || !runtime.currentUser || !effectiveOnline) return null;
      if (isGuideOrKnowledgeQuery()) return null;

      if (/(علم|تعليم|اقرا|قراءه).*(اشعار|اشعارات|التنبيهات)/.test(norm)) {
        return { name: 'propose_mark_notifications_read', args: { all: true } };
      }

      const entities = extractRouteEntities(combined, liveContext);

      if (runtime.currentUser.role === 'driver') {
        if (/(خليني|اجعلني|خلي|حول|غير|عدل|حدث|ضبط).*(متاح|شغال|جاهز)/.test(norm)) {
          return { name: 'propose_driver_availability', args: { availabilityStatus: 'available' } };
        }
        if (/(خليني|اجعلني|خلي|حول|غير|عدل|حدث|ضبط).*(مشغول)/.test(norm)) {
          return { name: 'propose_driver_availability', args: { availabilityStatus: 'busy' } };
        }
        if (/(خليني|اجعلني|خلي|حول|غير|عدل|حدث|ضبط).*(غير متصل|مغلق|غير متاح|ايقاف)/.test(norm)) {
          return { name: 'propose_driver_availability', args: { availabilityStatus: 'offline' } };
        }
        const priceMatch = norm.match(/(?:غير|عدل|حدث|ارفع|خفض|خلي|ضبط|سعري|السعر).*?(\d{2,6})/);
        if (priceMatch && /(سعر|سعري|التسعيره|الاجره)/.test(norm)) {
          return { name: 'propose_driver_default_price', args: { priceYer: Number(priceMatch[1]) } };
        }
        if (/(اقبل|قبول|اعتمد|خذ)\s*(الطلب|طلب|المشوار)/.test(norm)) {
          return {
            name: 'propose_driver_accept_request',
            args: entities.refId ? { requestId: entities.refId } : {},
          };
        }
        if (/(ارفض|رفض)\s*(الطلب|طلب|المشوار)/.test(norm)) {
          return {
            name: 'propose_driver_reject_request',
            args: entities.refId ? { requestId: entities.refId } : {},
          };
        }
      }

      if (runtime.currentUser.role === 'passenger') {
        if (/(الغاء|الغي|الغ|كنسل).*(مقعد|حجز مشترك|المشترك)/.test(norm)) {
          return { name: 'propose_cancel_shared_booking', args: {} };
        }
        if (/(الغاء|الغي|الغ|كنسل).*(الطلب|طلبي|طلب الرحله|رحلتي|الحجز)/.test(norm)) {
          return {
            name: 'propose_cancel_trip_request',
            args: entities.refId ? { requestId: entities.refId } : {},
          };
        }

        const isSharedSeatBooking =
          /(احجز|حجز|اطلب|اريد|خذ|ثبت)/.test(norm) &&
          /(مقعد|مشترك|خط مشترك|مقاعد)/.test(norm);
        if (isSharedSeatBooking) {
          const originName = entities.origin?.name;
          const destName = entities.destination?.name;
          return {
            name: 'propose_book_shared_seat',
            args: {
              ...(originName ? { originArea: originName } : {}),
              ...(destName ? { destinationArea: destName } : {}),
            },
          };
        }

        const wantsTripBooking =
          /(احجز|حجز|اطلب|طلب رحله|طلب مشوار|اريد سياره|اريد مشوار|اريد باص|اريد رحله|اريد تاكسي|وديني|وصلني|اروح|توصيل الي)/.test(
            norm
          );
        const isCompletingBookSlots =
          slots.lastIntent === 'mutate_book_trip' &&
          (slots.awaitingSlot === 'origin' || slots.awaitingSlot === 'destination') &&
          Boolean(entities.origin || entities.destination);

        if (wantsTripBooking || isCompletingBookSlots) {
          const originAreaName =
            slots.awaitingSlot === 'origin' && entities.origin && !entities.destination
              ? entities.origin.name
              : entities.origin?.name ||
                (slots.lastIntent === 'mutate_book_trip' ? slots.originAreaName : undefined);
          const destinationAreaName =
            slots.awaitingSlot === 'destination' && (entities.destination || entities.origin)
              ? (entities.destination || entities.origin)!.name
              : entities.destination?.name ||
                (slots.lastIntent === 'mutate_book_trip' ? slots.destinationAreaName : undefined);

          if (originAreaName && destinationAreaName) {
            const paxMatch = norm.match(/(\d{1,2})\s*(?:ركاب|راكب|اشخاص|شخص|مقاعد|مقعد)/);
            return {
              name: 'propose_create_trip_request',
              args: {
                originArea: originAreaName,
                destinationArea: destinationAreaName,
                ...(entities.vehicleType || slots.vehicleType
                  ? { vehicleType: entities.vehicleType || slots.vehicleType }
                  : {}),
                ...(paxMatch ? { passengersCount: Number(paxMatch[1]) } : {}),
              },
            };
          }
        }
      }

      return null;
    };

    const proposalMatch = pickProposalTool();
    if (proposalMatch && runtime) {
      setMessages((prev) => [...prev, userMsg]);
      setDraftText('');
      setInterimText('');
      setLastInputChannel('text');
      setIsFetchingCards(true);

      Promise.resolve()
        .then(() => buildPendingConfirmationFromTool(proposalMatch.name, proposalMatch.args, runtime))
        .then((prop) => {
          if (prop.pendingConfirmation) {
            setSlots((prev) => ({
              ...prev,
              lastIntent:
                proposalMatch.name === 'propose_create_trip_request'
                  ? 'mutate_book_trip'
                  : prev.lastIntent,
              awaitingSlot: undefined,
            }));
            setMessages((prev) => [
              ...prev,
              {
                id: makeMessageId('ast_cfm'),
                sender: 'assistant',
                channel,
                title: prop.pendingConfirmation!.title,
                text: 'يرجى مراجعة التفاصيل أدناه والضغط على «تأكيد التنفيذ» لإتمام العملية فعلياً، أو «إلغاء» للتراجع.',
                pendingConfirmation: prop.pendingConfirmation,
                confirmationStatus: 'pending',
                groundedSourceNote: prop.groundedSourceNote,
                createdAt: new Date().toISOString(),
              },
            ]);
          } else {
            setMessages((prev) => [
              ...prev,
              {
                id: makeMessageId('ast_info'),
                sender: 'assistant',
                channel,
                title: 'لا يمكن تجهيز بطاقة التأكيد',
                text: String(prop.summaryForModel.error || 'تعذر تجهيز الإجراء حالياً لعدم توفر بيانات مكتملة.'),
                groundedSourceNote: prop.groundedSourceNote,
                createdAt: new Date().toISOString(),
              },
            ]);
          }
        })
        .catch(() => {
          runLocalTurn('تعذر الوصول إلى البيانات المباشرة على الخادم لتجهيز بطاقة التأكيد.');
        })
        .finally(() => {
          setIsFetchingCards(false);
        });
      return;
    }

    const pickReadTool = (): { name: string; args: Record<string, unknown> } | null => {
      if (!runtime || !runtime.currentUser) return null;
      if (isGuideOrKnowledgeQuery()) return null;
      if (/(شكاوي|شكوى|شكوتي|بلاغ)/.test(norm)) {
        return { name: 'get_my_complaints', args: {} };
      }
      if (/(اشعار|اشعارات|تنبيه|رسايل|رسائل|محادثه|محادثات|دردشه)/.test(norm)) {
        return { name: 'get_my_notifications_and_chats', args: {} };
      }
      if (/(مجدول|مواعيد|موعد|جدول)/.test(norm)) {
        return { name: 'get_my_schedules', args: {} };
      }
      if (/(خطوط|خط سير|خط\b|مسار|مشترك|مقعد|مقاعد|مناطق|باص|باصات|فاص)/.test(norm)) {
        return { name: 'get_areas_and_routes', args: {} };
      }
      if (/(احصائيات|ملخص النظام|تقرير اداري)/.test(norm)) {
        return { name: 'get_platform_summary', args: {} };
      }
      if (/(رحلاتي|رحلتي|حاله الطلب|طلباتي|طلبي)/.test(norm)) {
        return { name: 'get_my_trips_and_requests', args: {} };
      }
      if (/(سايق|سايقين|سائق|سائقين|كابتن|متاحين|اقرب)/.test(norm)) {
        return { name: 'get_available_drivers', args: { onlyAvailable: true } };
      }
      return null;
    };

    const readToolMatch = pickReadTool();
    if (readToolMatch && runtime) {
      if (!effectiveOnline) {
        setMessages((prev) => [...prev, userMsg]);
        setDraftText('');
        setInterimText('');
        setLastInputChannel('text');
        runLocalTurn(
          'أنت غير متصل بالإنترنت حالياً، لذلك تعذّر إجراء قراءة لحظية من Firebase — لن يتم تخمين أي معلومة.'
        );
        return;
      }

      setMessages((prev) => [...prev, userMsg]);
      setDraftText('');
      setInterimText('');
      setLastInputChannel('text');
      setIsFetchingCards(true);

      Promise.resolve()
        .then(() => executeAssistantReadTool(readToolMatch.name, readToolMatch.args, runtime))
        .then((res) => {
          if (!res.ok) {
            runLocalTurn(
              String(res.summaryForModel.error || res.groundedSourceNote || 'تعذر جلب البيانات المباشرة حالياً.')
            );
            return;
          }
          const cardsText =
            res.cards.length > 0
              ? `قراءة مباشرة من «على وين» (${res.cards.length} سجل حقيقي وفق صلاحيات حسابك):`
              : readToolMatch.name === 'get_platform_summary'
              ? `ملخص التشغيل الحي: ${String(res.summaryForModel.approvedDrivers ?? 0)} سائق معتمد (${String(res.summaryForModel.availableDrivers ?? 0)} متاح)، ${String(res.summaryForModel.activeTrips ?? 0)} رحلة نشطة، ${String(res.summaryForModel.openRequests ?? 0)} طلب مفتوح.`
              : readToolMatch.name === 'get_areas_and_routes'
              ? 'باص / مقعد مشترك الآن: تم التحقق من الخادم ولا توجد خطوط أو مقاعد مشتركة متاحة حالياً ضمن هذه القراءة (لا أفترض توفر باص غير مسجّل). يمكنك فتح «خريطة الباصات» أو طلب «مشوار فردي» أو طرح «استفسار تعليمي».'
              : 'تم التحقق من الخادم: لا توجد سجلات مطابقة متاحة حالياً ضمن نطاق حسابك.';

          setMessages((prev) => [
            ...prev,
            {
              id: makeMessageId('ast_tool'),
              sender: 'assistant',
              channel,
              title:
                readToolMatch.name === 'get_areas_and_routes'
                  ? 'قراءة حية — باص / مقعد مشترك الآن'
                  : 'بيانات مباشرة من «على وين»',
              text: cardsText,
              cards: res.cards,
              groundedSourceNote: res.groundedSourceNote,
              createdAt: new Date().toISOString(),
            },
          ]);
        })
        .catch(() => {
          runLocalTurn('تعذر الوصول إلى Firebase حالياً لجلب قراءة لحظية — المعروض أدناه يقتصر على ملخص جلستك فقط.');
        })
        .finally(() => {
          setIsFetchingCards(false);
        });
      return;
    }

    setMessages((prev) => [...prev, userMsg]);
    setDraftText('');
    setInterimText('');
    setLastInputChannel('text');
    runLocalTurn();
  }, [draftText, effectiveOnline, interimText, isRecording, lastInputChannel, liveContext, liveServerAvailable, slots]);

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
      const executor = onExecuteConfirmedAction
        ? onExecuteConfirmedAction
        : runtimeRef.current
        ? (act: PendingConfirmationAction, sig: AbortSignal) =>
            executeConfirmedAssistantAction(act, runtimeRef.current!, sig)
        : null;

      if (!executor) {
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
            text: 'تعذر الوصول إلى جلسة المستخدم الحالية لتنفيذ الإجراء.',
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
        const res = await executor(action, controller.signal);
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
            groundedSourceNote: res.ok
              ? 'تم التحقق من نجاح الاستجابة الفعلية من الخادم.'
              : 'لم يتم تأكيد التنفيذ بسبب خطأ من الخادم.',
            createdAt: new Date().toISOString(),
          },
        ]);
        if (liveClientRef.current?.isActive()) {
          liveClientRef.current.sendText(
            res.ok
              ? `نتيجة تنفيذ البطاقة المؤكدة (${action.title}): نجح التنفيذ — ${res.message}`
              : `نتيجة تنفيذ البطاقة المؤكدة (${action.title}): فشل التنفيذ — ${res.message}`
          );
        }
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
    if (liveClientRef.current?.isActive()) {
      liveClientRef.current.sendText('قام المستخدم بإلغاء بطاقة التأكيد ولم يُجرَ أي تغيير.');
    }
  }, []);

  const visualVoiceState: AssistantVisualVoiceState = useMemo(() => {
    if (!effectiveOnline) return 'offline';
    if (isFetchingCards || Boolean(busyActionId)) return 'processing';
    if (liveState === 'connecting') return 'connecting';
    if (liveState === 'speaking') return 'speaking';
    if (liveState === 'listening') return 'listening';
    if (isRecording) return 'fallback_recording';
    if (liveState === 'error') return 'error';
    return 'idle';
  }, [busyActionId, effectiveOnline, isFetchingCards, isRecording, liveState]);

  const effectiveAudioLevel =
    visualVoiceState === 'speaking' ? outputAudioLevel : inputAudioLevel;

  const isLiveActive =
    liveState === 'connecting' ||
    liveState === 'listening' ||
    liveState === 'speaking';

  const handleSecondaryVoiceButton = useCallback(() => {
    if (isLiveActive) {
      stopAllVoiceActivity();
      return;
    }
    if (isRecording) {
      sttRef.current?.stop();
      setIsRecording(false);
      return;
    }
    if (isFallbackMode) {
      handleToggleFallbackRecording();
      return;
    }
    setViewMode('live');
    void handleStartOrToggleLiveSession();
  }, [
    handleStartOrToggleLiveSession,
    handleToggleFallbackRecording,
    isFallbackMode,
    isLiveActive,
    isRecording,
    stopAllVoiceActivity,
  ]);

  if (!isOpen) {
    // Elegant circular smart assistant button centered above mobile bottom nav, anchored on desktop.
    // Pulse/wave rings appear STRICTLY when a live streaming session is active.
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        dir="rtl"
        aria-label="فتح مساعد على وين الذكي"
        title="مساعد «على وين» الذكي"
        className={`fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-1/2 z-50 flex h-13 w-13 -translate-x-1/2 items-center justify-center rounded-full bg-teal-800 text-white shadow-lg shadow-teal-950/25 transition hover:bg-teal-700 hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 active:scale-95 sm:bottom-5 sm:left-5 sm:h-14 sm:w-14 sm:translate-x-0 ${
          isLiveActive
            ? 'ring-2 ring-teal-300 ring-offset-2 ring-offset-white dark:ring-offset-slate-900'
            : 'ring-1 ring-white/20'
        }`}
      >
        {isLiveActive && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -inset-1.5 animate-ping rounded-full border border-teal-400/70"
          />
        )}
        <AlaWaynAssistantEmblem className="h-6 w-6 sm:h-7 sm:w-7" />
      </button>
    );
  }

  return (
    <section
      dir="rtl"
      aria-label="مساعد على وين الذكي"
      className="fixed inset-x-2 bottom-2 z-50 flex h-[min(90dvh,720px)] flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700/90 dark:bg-slate-900 sm:inset-x-auto sm:bottom-5 sm:left-5 sm:h-[min(680px,84vh)] sm:w-[min(440px,calc(100vw-2.5rem))] sm:rounded-2xl"
    >
      {/* Header with compact secondary voice control & privacy tools */}
      <header className="flex items-center justify-between gap-2 bg-teal-800 px-4 py-3 text-white">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15">
            {isLiveActive && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 animate-pulse rounded-xl ring-2 ring-teal-200/75"
              />
            )}
            <AlaWaynAssistantEmblem className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display truncate text-sm font-bold">مساعد «على وين»</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px]">
              <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white/15 px-1.5 py-0.5 font-medium text-white">
                <ShieldCheck className="h-3 w-3 shrink-0" />
                <span>نطاق: {contextScopeLabelArabic(liveContext)}</span>
              </span>
              {!effectiveOnline ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-500/25 px-1.5 py-0.5 font-medium text-amber-100">
                  <WifiOff className="h-3 w-3 shrink-0" />
                  <span>غير متصل</span>
                </span>
              ) : isFallbackMode ? (
                <span
                  title="المسار الأساسي: الكتابة والإملاء الصوتي والأدوات المحلية دون بث صوتي مباشر"
                  className="inline-flex shrink-0 items-center rounded-md bg-teal-950/40 px-1.5 py-0.5 font-medium text-teal-100"
                >
                  كتابة وأدوات محلية
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {/* Secondary voice session trigger inside toolbar */}
          <button
            type="button"
            onClick={handleSecondaryVoiceButton}
            title={
              isLiveActive || isRecording
                ? 'إيقاف الجلسة الصوتية'
                : isFallbackMode
                ? 'إملاء صوتي بديل'
                : 'تشغيل الجلسة الصوتية المباشرة'
            }
            aria-label={isLiveActive || isRecording ? 'إيقاف الجلسة الصوتية' : 'خيار صوتي'}
            className={`flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl transition ${
              isLiveActive || isRecording
                ? 'bg-emerald-500 text-white hover:bg-emerald-600'
                : 'hover:bg-white/15'
            }`}
          >
            {isLiveActive || isRecording ? (
              <Square className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </button>

          {ttsAvailable && (
            <button
              type="button"
              onClick={handleToggleMute}
              title={isMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
              aria-label={isMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl transition hover:bg-white/15"
            >
              {isMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleRefreshContext()}
            disabled={isRefreshingContext}
            title="تحديث البيانات"
            aria-label="تحديث البيانات"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl transition hover:bg-white/15 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${isRefreshingContext ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setConfirmClearOpen((prev) => !prev)}
            title="مسح سجل المحادثة"
            aria-label="مسح سجل المحادثة"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl transition hover:bg-white/15"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              stopAllVoiceActivity();
              setConfirmClearOpen(false);
              setIsOpen(false);
            }}
            title="إغلاق"
            aria-label="إغلاق المساعد"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl transition hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Inline clear/delete chat confirmation (no window.confirm) */}
      {confirmClearOpen && (
        <div className="flex items-center justify-between gap-2 border-b border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900 dark:border-rose-800/80 dark:bg-rose-950/40 dark:text-rose-200">
          <span className="font-medium">مسح سجل هذه الجلسة المحلية فقط؟ (لن تتأثر رحلاتك أو حسابك)</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleConfirmClearHistory}
              className="min-h-[32px] rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 whitespace-nowrap"
            >
              مسح
            </button>
            <button
              type="button"
              onClick={() => setConfirmClearOpen(false)}
              className="min-h-[32px] rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 whitespace-nowrap"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {/* Segmented switcher: Text Chat (primary) <-> Live Session View in the same session */}
      <div className="border-b border-slate-200/80 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-900/90">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setViewMode('chat')}
            className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
              viewMode === 'chat'
                ? 'bg-white text-teal-900 shadow-sm dark:bg-slate-900 dark:text-teal-200'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            <MessageSquareText className="h-3.5 w-3.5 shrink-0" />
            <span>المحادثة الكتابية</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('live')}
            className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
              viewMode === 'live'
                ? 'bg-white text-teal-900 shadow-sm dark:bg-slate-900 dark:text-teal-200'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            <AlaWaynAssistantEmblem className="h-3.5 w-3.5 shrink-0" />
            <span>الجلسة المباشرة</span>
          </button>
        </div>
      </div>

      {/* Non-blocking notices & optional manual support link (hidden safely when empty) */}
      {viewMode === 'chat' && (contextNotice || voiceNotice || (effectiveOnline && liveServerAvailable === false && primarySupportContact)) && (
        <div className="space-y-1.5 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/40 dark:text-amber-200">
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
          {effectiveOnline && liveServerAvailable === false && primarySupportContact && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700 dark:text-slate-200">
              <span>الكتابة والإملاء الصوتي والأدوات متاحة بالكامل.</span>
              <a
                href={`https://wa.me/${primarySupportContact.phone}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-teal-800 underline-offset-2 hover:underline dark:text-teal-300"
              >
                <span>دعم واتساب</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            </div>
          )}
        </div>
      )}

      {/* Main Content Area */}
      {viewMode === 'live' ? (
        <div className="flex flex-1 flex-col overflow-hidden bg-gradient-to-b from-slate-50 to-white dark:from-slate-950 dark:to-slate-900">
          <LiveVoiceStage
            state={visualVoiceState}
            audioLevel={effectiveAudioLevel}
            isLiveAvailable={liveServerAvailable}
            isFallbackMode={isFallbackMode}
            isOnline={effectiveOnline}
            isAuthenticated={liveContext.isAuthenticated}
            userTranscript={interimText}
            assistantTranscript={liveAssistantPreview}
            voiceNotice={voiceNotice}
            onPrimaryAssistantPress={handlePrimaryOrbPress}
            onStopSession={stopAllVoiceActivity}
            onInterrupt={handleInterruptLive}
            onSwitchToChat={() => setViewMode('chat')}
          />
        </div>
      ) : (
        <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50 px-3 py-3 dark:bg-slate-950">
          {/* Active live session synchronized bar when viewing messages */}
          {isLiveActive && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50/80 px-3 py-2 text-xs text-teal-900 dark:border-teal-800/80 dark:bg-teal-950/40 dark:text-teal-200">
              <span className="font-semibold">
                {liveState === 'speaking'
                  ? 'المساعد يتحدث الآن في الجلسة المباشرة'
                  : liveState === 'connecting'
                  ? 'جارٍ الاتصال بالجلسة المباشرة...'
                  : 'الجلسة الصوتية المباشرة نشطة'}
              </span>
              <div className="flex shrink-0 items-center gap-1">
                {liveState === 'speaking' && (
                  <button
                    type="button"
                    onClick={handleInterruptLive}
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 text-[11px] font-semibold text-emerald-800 dark:border-emerald-700 dark:bg-slate-900 dark:text-emerald-200"
                  >
                    <Hand className="h-3 w-3" />
                    <span>مقاطعة</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={stopAllVoiceActivity}
                  className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-rose-600 px-2 text-[11px] font-semibold text-white hover:bg-rose-700"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>إيقاف</span>
                </button>
              </div>
            </div>
          )}

          {messages.map((msg) => {
            const isUser = msg.sender === 'user';
            const isSpeaking = speakingMessageId === msg.id;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-start' : 'items-end'}`}
              >
                <div
                  className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                    isUser
                      ? 'rounded-tr-sm bg-teal-800 text-white shadow-sm'
                      : 'rounded-tl-sm border border-slate-200/90 bg-white text-slate-800 dark:border-slate-700/80 dark:bg-slate-800 dark:text-slate-100'
                  }`}
                >
                  {msg.title && !isUser && (
                    <p className="mb-1 text-xs font-bold text-teal-800 dark:text-teal-300">
                      {msg.title}
                    </p>
                  )}

                  {msg.text && <p className="whitespace-pre-wrap">{msg.text}</p>}

                  {msg.bullets && msg.bullets.length > 0 && (
                    <ul className="mt-2 list-disc space-y-1 pr-4 text-xs text-slate-700 dark:text-slate-200">
                      {msg.bullets.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  )}

                  {msg.cards && msg.cards.length > 0 && <AssistantCardsList cards={msg.cards} />}

                  {msg.clarifyingQuestion && (
                    <p className="mt-2 rounded-lg bg-teal-50 px-2.5 py-1.5 text-xs font-medium text-teal-900 dark:bg-teal-900/30 dark:text-teal-200">
                      {msg.clarifyingQuestion}
                    </p>
                  )}

                  {/* Confirmation Gate Card */}
                  {msg.pendingConfirmation && (
                    <div className="mt-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-slate-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-slate-100">
                      <p className="font-bold">{msg.pendingConfirmation.title}</p>
                      <p className="mt-1 leading-relaxed text-slate-700 dark:text-slate-300">
                        {msg.pendingConfirmation.summary}
                      </p>
                      {msg.confirmationStatus === 'pending' ? (
                        <div className="mt-3 flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyActionId === msg.pendingConfirmation.id}
                            onClick={() =>
                              void handleConfirmAction(msg.id, msg.pendingConfirmation!)
                            }
                            className="flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-teal-800 px-3 font-semibold text-white transition hover:bg-teal-700 disabled:opacity-60"
                          >
                            <Check className="h-4 w-4" />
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
                            className="flex min-h-[42px] items-center justify-center rounded-xl border border-slate-300 bg-white px-3.5 font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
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

                  {!isUser && (msg.groundedSourceNote || msg.freshness) && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-slate-100 pt-1.5 text-[10px] text-slate-500 dark:border-slate-700 dark:text-slate-400">
                      {msg.groundedSourceNote && <span>{msg.groundedSourceNote}</span>}
                      {msg.freshness && (
                        <span
                          className={`inline-flex shrink-0 items-center rounded px-1.5 py-0.5 font-medium ${
                            msg.freshness === 'liveUnavailable'
                              ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
                              : msg.freshness === 'sessionSummary'
                              ? 'bg-slate-100 text-slate-700 dark:bg-slate-700/70 dark:text-slate-200'
                              : 'bg-teal-50 text-teal-800 dark:bg-teal-950/50 dark:text-teal-200'
                          }`}
                        >
                          {formatFreshnessBadgeAr(msg.freshness).label}
                        </span>
                      )}
                    </div>
                  )}

                  {!isUser && ttsAvailable && (
                    <div className="mt-1.5 flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => handleToggleSpeak(msg)}
                        className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-teal-800 transition hover:bg-teal-50 dark:text-teal-300 dark:hover:bg-teal-900/30"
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

          {isFetchingCards && (
            <div className="flex items-end">
              <div className="rounded-2xl rounded-tl-sm border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                جارٍ جلب البيانات الحية من «على وين»...
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
      )}

      {/* Primary Text Input Area (prominent & clear) */}
      <footer className="pb-safe border-t border-slate-200 bg-white p-2.5 dark:border-slate-700/80 dark:bg-slate-900">
        {viewMode === 'chat' && !isRecording && quickPrompts.length > 0 && (
          <div
            aria-label="أسئلة سريعة مقترحة"
            className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {quickPrompts.map((chip) => (
              <button
                key={chip.id}
                type="button"
                disabled={isFetchingCards || Boolean(busyActionId)}
                onClick={() => handleSend(chip.prompt)}
                className="min-h-[32px] shrink-0 rounded-full border border-teal-200 bg-teal-50/80 px-3 text-[11px] font-medium text-teal-900 transition hover:bg-teal-100 disabled:opacity-50 dark:border-teal-800/80 dark:bg-teal-950/50 dark:text-teal-200 dark:hover:bg-teal-900/60 whitespace-nowrap"
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}
        {viewMode === 'chat' && interimText && (
          <p className="mb-1.5 rounded-lg bg-teal-50 px-2.5 py-1.5 text-xs text-teal-900 dark:bg-teal-900/30 dark:text-teal-200">
            جارٍ الاستماع: {interimText}
          </p>
        )}
        <div className="flex items-end gap-2">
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
            placeholder={
              !effectiveOnline
                ? 'غير متصل — اسأل عن البيانات المحمّلة أو اكتب «مساعدة»...'
                : isLiveActive
                ? 'اكتب رسالتك داخل نفس الجلسة المباشرة...'
                : isFallbackMode
                ? 'اكتب سؤالك أو طلبك (أو استخدم الإملاء الصوتي)...'
                : 'اكتب سؤالك أو طلبك (لا يُنفّذ تعديل دون تأكيد)...'
            }
            className="max-h-24 min-h-[44px] flex-1 resize-none rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
          />

          {isFallbackMode && sttAvailable && (
            <button
              type="button"
              onClick={handleToggleFallbackRecording}
              title={isRecording ? 'إيقاف الإملاء الصوتي' : 'إملاء صوتي'}
              aria-label={isRecording ? 'إيقاف الإملاء الصوتي' : 'بدء الإملاء الصوتي'}
              className={`flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl transition ${
                isRecording
                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {isRecording ? (
                <Square className="h-4 w-4 fill-current" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => handleSend()}
            disabled={!draftText.trim() && !interimText.trim()}
            aria-label="إرسال الرسالة"
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-teal-800 text-white transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </footer>
    </section>
  );
};
