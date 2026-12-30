import React from 'react';
import {
  Hand,
  Loader2,
  MessageSquareText,
  MicOff,
  Square,
  WifiOff,
} from 'lucide-react';

export type AssistantVisualVoiceState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'fallback_recording'
  | 'offline'
  | 'error';

export const AlaWaynAssistantEmblem: React.FC<{ className?: string }> = ({
  className = 'h-7 w-7',
}) => (
  <svg
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={className}
  >
    {/* Minimal 4-point compass-star mark representing smart guidance for «على وين» */}
    <path
      d="M16 3.5L19.1 12.9L28.5 16L19.1 19.1L16 28.5L12.9 19.1L3.5 16L12.9 12.9L16 3.5Z"
      fill="currentColor"
    />
    <circle cx="24.5" cy="7.5" r="2" fill="currentColor" fillOpacity="0.85" />
  </svg>
);

export interface LiveVoiceStageProps {
  state: AssistantVisualVoiceState;
  audioLevel: number;
  isLiveAvailable: boolean | null;
  isFallbackMode: boolean;
  isOnline: boolean;
  isAuthenticated: boolean;
  userTranscript: string;
  assistantTranscript: string;
  voiceNotice: string | null;
  onPrimaryAssistantPress: () => void;
  onStopSession: () => void;
  onInterrupt: () => void;
  onSwitchToChat: () => void;
}

const WAVE_BAR_COUNT = 9;
const WAVE_BASE_PROFILE = [0.3, 0.5, 0.72, 0.92, 1, 0.92, 0.72, 0.5, 0.3];

interface StateMeta {
  title: string;
  subtitle: string;
  ringColor: string;
  buttonBg: string;
  waveColor: string;
  labelColor: string;
}

function getStateMeta(
  state: AssistantVisualVoiceState,
  isFallbackMode: boolean,
  isAuthenticated: boolean
): StateMeta {
  switch (state) {
    case 'connecting':
      return {
        title: 'جارٍ الاتصال...',
        subtitle: 'يتم تجهيز الجلسة المباشرة الآمنة',
        ringColor: 'border-amber-400/70 dark:border-amber-400/60',
        buttonBg: 'bg-amber-600 hover:bg-amber-700 text-white shadow-amber-900/20',
        waveColor: 'bg-amber-500 dark:bg-amber-400',
        labelColor: 'text-amber-700 dark:text-amber-300',
      };
    case 'listening':
      return {
        title: 'أستمع إليك الآن',
        subtitle: 'تحدّث بطبيعتك باللهجة العدنية أو الفصحى',
        ringColor: 'border-teal-400/80 dark:border-teal-400/70',
        buttonBg: 'bg-teal-700 hover:bg-teal-800 text-white shadow-teal-950/25',
        waveColor: 'bg-teal-600 dark:bg-teal-400',
        labelColor: 'text-teal-800 dark:text-teal-300',
      };
    case 'processing':
      return {
        title: 'جارٍ المعالجة...',
        subtitle: 'يتم التحقق من البيانات الحية وتجهيز الرد',
        ringColor: 'border-sky-400/75 dark:border-sky-400/60',
        buttonBg: 'bg-sky-700 hover:bg-sky-800 text-white shadow-sky-950/20',
        waveColor: 'bg-sky-600 dark:bg-sky-400',
        labelColor: 'text-sky-800 dark:text-sky-300',
      };
    case 'speaking':
      return {
        title: 'المساعد يتحدث الآن',
        subtitle: 'يمكنك التحدث في أي لحظة أو الضغط للمقاطعة',
        ringColor: 'border-emerald-400/85 dark:border-emerald-400/70',
        buttonBg: 'bg-emerald-700 hover:bg-emerald-800 text-white shadow-emerald-950/25',
        waveColor: 'bg-emerald-600 dark:bg-emerald-400',
        labelColor: 'text-emerald-800 dark:text-emerald-300',
      };
    case 'fallback_recording':
      return {
        title: 'وضع الإملاء الصوتي البديل',
        subtitle: 'سيُعرض النص لتراجعه قبل الإرسال',
        ringColor: 'border-teal-400/70 dark:border-teal-400/60',
        buttonBg: 'bg-teal-700 hover:bg-teal-800 text-white shadow-teal-950/25',
        waveColor: 'bg-teal-600 dark:bg-teal-400',
        labelColor: 'text-teal-800 dark:text-teal-300',
      };
    case 'offline':
      return {
        title: 'لا يوجد اتصال بالإنترنت',
        subtitle: 'العرض المحلي للبيانات المحمّلة فقط — لا تُنفّذ حجوزات أو تعديلات دون اتصال',
        ringColor: 'border-slate-300 dark:border-slate-600',
        buttonBg: 'bg-slate-600 hover:bg-slate-700 text-white shadow-slate-900/20',
        waveColor: 'bg-slate-400 dark:bg-slate-600',
        labelColor: 'text-slate-700 dark:text-slate-300',
      };
    case 'error':
      return {
        title: 'تعذر بدء الجلسة المباشرة',
        subtitle: 'يمكنك متابعة الكتابة والإملاء الصوتي والأدوات المحلية مباشرة',
        ringColor: 'border-amber-300 dark:border-amber-700',
        buttonBg: 'bg-teal-800 hover:bg-teal-700 text-white shadow-teal-950/20',
        waveColor: 'bg-amber-400 dark:bg-amber-500',
        labelColor: 'text-amber-800 dark:text-amber-300',
      };
    case 'idle':
    default:
      return {
        title: isFallbackMode
          ? 'المسار الأساسي: الكتابة والأدوات المحلية'
          : isAuthenticated
          ? 'مساعد «على وين» الذكي'
          : 'مساعد «على وين» · زائر',
        subtitle: isFallbackMode
          ? 'البث الصوتي المباشر غير متاح على هذه الاستضافة — استخدم الكتابة أو الإملاء الصوتي (إن دعمه المتصفح) والأدوات المحلية'
          : isAuthenticated
          ? 'الكتابة هي الأساسية؛ اضغط على الشعار لجلسة صوتية اختيارية (لا يُنفّذ تعديل دون تأكيد)'
          : 'تصفّح شرح المزايا بالكتابة، وسجّل دخولك لبدء الجلسة المباشرة والأدوات الخاصة',
        ringColor: 'border-teal-200 dark:border-teal-800/70',
        buttonBg: 'bg-teal-800 hover:bg-teal-700 text-white shadow-teal-950/20',
        waveColor: 'bg-teal-500/35 dark:bg-teal-400/30',
        labelColor: 'text-teal-900 dark:text-teal-200',
      };
  }
}

export const LiveVoiceStage: React.FC<LiveVoiceStageProps> = ({
  state,
  audioLevel,
  isFallbackMode,
  isOnline,
  isAuthenticated,
  userTranscript,
  assistantTranscript,
  voiceNotice,
  onPrimaryAssistantPress,
  onStopSession,
  onInterrupt,
  onSwitchToChat,
}) => {
  const meta = getStateMeta(state, isFallbackMode, isAuthenticated);
  const isSessionActive =
    state === 'connecting' ||
    state === 'listening' ||
    state === 'processing' ||
    state === 'speaking' ||
    state === 'fallback_recording';

  const clampedLevel = Math.max(0, Math.min(1, audioLevel));
  const outerRingScale = isSessionActive ? 1.08 + clampedLevel * 0.24 : 1;
  const innerRingScale = isSessionActive ? 1.03 + clampedLevel * 0.14 : 1;

  return (
    <div
      dir="rtl"
      className="flex flex-1 flex-col items-center justify-between gap-4 overflow-y-auto px-5 py-6 text-center"
    >
      {/* State headline */}
      <div className="max-w-xs space-y-1.5">
        <p className={`font-display text-lg font-bold tracking-tight ${meta.labelColor}`}>
          {meta.title}
        </p>
        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {meta.subtitle}
        </p>
      </div>

      {/* Centered circular «على وين» smart assistant button (rings animate ONLY during active live session) */}
      <div className="relative flex h-40 w-40 shrink-0 items-center justify-center">
        {isSessionActive && (
          <>
            <span
              aria-hidden="true"
              style={{
                transform: `scale(${outerRingScale.toFixed(3)})`,
                opacity: 0.32 + clampedLevel * 0.4,
              }}
              className={`pointer-events-none absolute inset-0 rounded-full border-2 transition-transform duration-150 ${meta.ringColor} ${
                state === 'connecting' || state === 'processing' ? 'animate-pulse' : ''
              }`}
            />
            <span
              aria-hidden="true"
              style={{
                transform: `scale(${innerRingScale.toFixed(3)})`,
                opacity: 0.5 + clampedLevel * 0.35,
              }}
              className={`pointer-events-none absolute inset-4 rounded-full border transition-transform duration-150 ${meta.ringColor}`}
            />
          </>
        )}

        <button
          type="button"
          onClick={onPrimaryAssistantPress}
          disabled={state === 'offline' && !isOnline}
          aria-label={
            state === 'speaking'
              ? 'مقاطعة المساعد والاستماع'
              : isSessionActive
              ? 'إيقاف الجلسة المباشرة'
              : 'تشغيل جلسة مساعد على وين المباشرة'
          }
          className={`relative z-10 flex h-24 w-24 items-center justify-center rounded-full shadow-lg transition-transform duration-150 hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-teal-500/40 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60 ${meta.buttonBg}`}
        >
          {state === 'connecting' || state === 'processing' ? (
            <Loader2 className="h-9 w-9 animate-spin" />
          ) : state === 'offline' ? (
            <WifiOff className="h-8 w-8" />
          ) : (
            <AlaWaynAssistantEmblem className="h-11 w-11" />
          )}
        </button>
      </div>

      {/* Subtle equalizer bars shown ONLY while live session is active */}
      {isSessionActive ? (
        <div
          aria-hidden="true"
          className="flex h-9 items-center justify-center gap-1.5"
        >
          {Array.from({ length: WAVE_BAR_COUNT }).map((_, idx) => {
            const base = WAVE_BASE_PROFILE[idx] ?? 0.5;
            let scaleY = 0.25;
            if (state === 'listening' || state === 'speaking' || state === 'fallback_recording') {
              const harmonic = Math.sin(idx * 1.15 + clampedLevel * 12) * 0.14;
              scaleY = Math.max(0.24, Math.min(1, 0.26 + (clampedLevel * 0.8 + Math.abs(harmonic)) * base));
            } else {
              scaleY = 0.3 + base * 0.35;
            }
            return (
              <span
                key={idx}
                style={{ transform: `scaleY(${scaleY.toFixed(3)})` }}
                className={`h-8 w-1.5 origin-center rounded-full transition-transform duration-150 ${meta.waveColor} ${
                  state === 'connecting' || state === 'processing' ? 'animate-pulse' : ''
                }`}
              />
            );
          })}
        </div>
      ) : (
        <div className="h-9" aria-hidden="true" />
      )}

      {/* Synchronized live transcript preview */}
      <div className="w-full max-w-sm space-y-2">
        {userTranscript && (
          <p className="rounded-xl border border-slate-200/80 bg-white/90 px-3 py-2 text-xs leading-relaxed text-slate-700 dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-200">
            <span className="font-semibold text-teal-800 dark:text-teal-300">أنت: </span>
            {userTranscript}
          </p>
        )}

        {assistantTranscript && (
          <p className="line-clamp-4 rounded-xl border border-teal-200/70 bg-teal-50/70 px-3 py-2 text-xs leading-relaxed text-slate-900 dark:border-teal-800/70 dark:bg-teal-950/40 dark:text-slate-100">
            {assistantTranscript}
          </p>
        )}

        {voiceNotice && (
          <p className="flex items-start justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
            <MicOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{voiceNotice}</span>
          </p>
        )}
      </div>

      {/* Clear action bar: Barge-in / Stop / Primary switch back to text chat */}
      <div className="flex w-full max-w-sm flex-wrap items-center justify-center gap-2 pt-1">
        {state === 'speaking' && (
          <button
            type="button"
            onClick={onInterrupt}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-4 text-xs font-semibold text-emerald-900 transition hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200 dark:hover:bg-emerald-900/50 whitespace-nowrap shrink-0"
          >
            <Hand className="h-4 w-4" />
            <span>مقاطعة</span>
          </button>
        )}

        {isSessionActive && (
          <button
            type="button"
            onClick={onStopSession}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white transition hover:bg-rose-700 whitespace-nowrap shrink-0"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            <span>إيقاف الجلسة</span>
          </button>
        )}

        <button
          type="button"
          onClick={onSwitchToChat}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-teal-800 px-4 text-xs font-semibold text-white transition hover:bg-teal-700 whitespace-nowrap shrink-0"
        >
          <MessageSquareText className="h-4 w-4" />
          <span>العودة للمحادثة الكتابية</span>
        </button>
      </div>
    </div>
  );
};
