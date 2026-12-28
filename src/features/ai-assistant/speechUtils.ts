interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionResultList {
  length: number;
  [index: number]: BrowserSpeechRecognitionResult;
}

interface BrowserSpeechRecognitionEvent extends Event {
  resultIndex: number;
  results: BrowserSpeechRecognitionResultList;
}

interface BrowserSpeechRecognitionErrorEvent extends Event {
  error: string;
  message?: string;
}

interface BrowserSpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isSttSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export function isTtsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/**
 * Strips URLs, markdown syntax, bullets, and extra symbols before TTS playback.
 */
export function stripForSpeech(text: string): string {
  if (!text) return '';
  return text
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/www\.\S+/gi, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*|__|\*|_|~~|#+|>+/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[•|↔→]/g, '، ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface SpeechSessionOptions {
  primaryLang?: string;
  fallbackLang?: string;
  /** Hard upper bound for a single recording session (default: 45s). */
  timeoutMs?: number;
  /** Active silence watchdog reset on every interim/final result (default: 15s). */
  silenceTimeoutMs?: number;
  /** Maximum automatic retries for transient 'no-speech' or 'network' errors (default: 1). */
  maxTransientRetries?: number;
  onInterim?: (interimText: string) => void;
  onFinal?: (finalText: string) => void;
  onStatusChange?: (status: 'listening' | 'retrying' | 'fallback_lang') => void;
  onError?: (friendlyMessage: string, code: string) => void;
  onEnd?: () => void;
}

export interface SpeechSessionController {
  start: () => boolean;
  stop: () => void;
  abort: () => void;
}

function mapSttErrorArabic(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'تم رفض إذن الميكروفون. يمكنك السماح به من إعدادات المتصفح أو الكتابة يدوياً.';
    case 'no-speech':
      return 'لم يتم التقاط صوت واضح. يمكنك إعادة المحاولة قرب الميكروفون أو الكتابة مباشرة.';
    case 'audio-capture':
      return 'تعذر الوصول إلى الميكروفون في هذا الجهاز.';
    case 'network':
      return 'ضعف الاتصال بالإنترنت أثناء التعرف الصوتي. يمكنك إعادة المحاولة أو الكتابة يدوياً.';
    case 'language-not-supported':
      return 'تم التحويل تلقائياً إلى اللغة العربية (ar-SA) لأن ar-YE غير مدعومة في هذا المتصفح.';
    case 'timeout':
      return 'انتهت مهلة التسجيل الصوتي. يمكنك مراجعة النص أو إعادة المحاولة.';
    default:
      return 'تعذر إكمال الإدخال الصوتي حالياً. يمكنك المتابعة بالكتابة.';
  }
}

/**
 * Push-to-talk Web Speech API wrapper with ar-YE default, automatic ar-SA fallback,
 * 15s active silence watchdog (reset on speech), max 1 safe transient retry (no loops),
 * abort safety, and full timer cleanup.
 */
export function createSpeechRecognitionSession(
  options: SpeechSessionOptions
): SpeechSessionController {
  const Ctor = getSpeechRecognitionCtor();
  const primaryLang = options.primaryLang || 'ar-YE';
  const fallbackLang = options.fallbackLang || 'ar-SA';
  const maxSessionMs = options.timeoutMs ?? 45000;
  const silenceTimeoutMs = options.silenceTimeoutMs ?? 15000;
  const maxTransientRetries = Math.min(Math.max(options.maxTransientRetries ?? 1, 0), 2);

  let recognition: BrowserSpeechRecognition | null = null;
  let maxTimerId: number | undefined;
  let silenceTimerId: number | undefined;
  let retryTimerId: number | undefined;
  let usedFallback = false;
  let transientRetries = 0;
  let stoppedManually = false;
  let isTransitioning = false;

  const clearTimers = () => {
    if (typeof window === 'undefined') return;
    if (maxTimerId !== undefined) {
      window.clearTimeout(maxTimerId);
      maxTimerId = undefined;
    }
    if (silenceTimerId !== undefined) {
      window.clearTimeout(silenceTimerId);
      silenceTimerId = undefined;
    }
    if (retryTimerId !== undefined) {
      window.clearTimeout(retryTimerId);
      retryTimerId = undefined;
    }
  };

  const resetSilenceWatchdog = (rec: BrowserSpeechRecognition) => {
    if (typeof window === 'undefined') return;
    if (silenceTimerId !== undefined) {
      window.clearTimeout(silenceTimerId);
    }
    silenceTimerId = window.setTimeout(() => {
      if (rec !== recognition || stoppedManually) return;
      stoppedManually = true;
      clearTimers();
      try {
        rec.stop();
      } catch {
        // ignore
      }
      options.onError?.(mapSttErrorArabic('no-speech'), 'no-speech');
    }, silenceTimeoutMs);
  };

  const launch = (lang: string): boolean => {
    if (!Ctor) {
      options.onError?.('الإدخال الصوتي غير مدعوم في هذا المتصفح. يمكنك الكتابة يدوياً.', 'unsupported');
      return false;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      options.onError?.(
        'أنت غير متصل بالإنترنت حالياً؛ التعرف الصوتي قد لا يعمل، ويمكنك الكتابة يدوياً.',
        'offline'
      );
      return false;
    }

    stoppedManually = false;
    isTransitioning = false;

    try {
      const rec = new Ctor();
      recognition = rec;
      rec.lang = lang;
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      clearTimers();
      resetSilenceWatchdog(rec);
      maxTimerId = window.setTimeout(() => {
        if (rec !== recognition || stoppedManually) return;
        stoppedManually = true;
        clearTimers();
        try {
          rec.stop();
        } catch {
          // ignore
        }
        options.onError?.(mapSttErrorArabic('timeout'), 'timeout');
      }, maxSessionMs);

      options.onStatusChange?.('listening');

      rec.onresult = (event) => {
        if (rec !== recognition) return;
        resetSilenceWatchdog(rec);
        let interim = '';
        let finalChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result?.[0]?.transcript || '';
          if (result.isFinal) {
            finalChunk += `${text} `;
          } else {
            interim += `${text} `;
          }
        }
        if (interim.trim()) {
          options.onInterim?.(interim.trim());
        }
        if (finalChunk.trim()) {
          options.onFinal?.(finalChunk.trim());
        }
      };

      rec.onerror = (event) => {
        if (rec !== recognition) return;
        clearTimers();
        const code = event.error || 'unknown';

        // Single safe fallback from ar-YE to ar-SA
        if (code === 'language-not-supported' && !usedFallback && lang !== fallbackLang) {
          usedFallback = true;
          isTransitioning = true;
          options.onStatusChange?.('fallback_lang');
          try {
            rec.abort();
          } catch {
            // ignore
          }
          retryTimerId = window.setTimeout(() => {
            if (!stoppedManually) {
              launch(fallbackLang);
            }
          }, 150);
          return;
        }

        // Single safe retry on transient no-speech / network drop (never loops infinitely)
        if (
          (code === 'no-speech' || code === 'network') &&
          !stoppedManually &&
          transientRetries < maxTransientRetries &&
          (typeof navigator === 'undefined' || navigator.onLine !== false)
        ) {
          transientRetries += 1;
          isTransitioning = true;
          options.onStatusChange?.('retrying');
          try {
            rec.abort();
          } catch {
            // ignore
          }
          retryTimerId = window.setTimeout(() => {
            if (!stoppedManually) {
              launch(usedFallback ? fallbackLang : primaryLang);
            }
          }, 350);
          return;
        }

        if (code === 'aborted' && stoppedManually) {
          return;
        }
        options.onError?.(mapSttErrorArabic(code), code);
      };

      rec.onend = () => {
        if (rec !== recognition || isTransitioning) return;
        clearTimers();
        options.onEnd?.();
      };

      rec.start();
      return true;
    } catch {
      clearTimers();
      options.onError?.(mapSttErrorArabic('unknown'), 'start_failed');
      return false;
    }
  };

  return {
    start: () => {
      transientRetries = 0;
      return launch(usedFallback ? fallbackLang : primaryLang);
    },
    stop: () => {
      stoppedManually = true;
      isTransitioning = false;
      clearTimers();
      try {
        recognition?.stop();
      } catch {
        // ignore
      }
    },
    abort: () => {
      stoppedManually = true;
      isTransitioning = false;
      clearTimers();
      try {
        recognition?.abort();
      } catch {
        // ignore
      }
    },
  };
}

export function stopArabicSpeech(): void {
  if (!isTtsSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
}

/**
 * Manual-only Arabic TTS playback (zero auto-play).
 * Strips markdown & URLs and prefers ar-YE / ar-SA / ar voices.
 */
export function speakArabicText(
  rawText: string,
  options?: {
    muted?: boolean;
    onStart?: () => void;
    onEnd?: () => void;
    onError?: () => void;
  }
): boolean {
  if (options?.muted || !isTtsSupported()) {
    options?.onEnd?.();
    return false;
  }

  const clean = stripForSpeech(rawText);
  if (!clean) {
    options?.onEnd?.();
    return false;
  }

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    const voices = window.speechSynthesis.getVoices?.() || [];
    const arVoice =
      voices.find((v) => v.lang.toLowerCase() === 'ar-ye') ||
      voices.find((v) => v.lang.toLowerCase() === 'ar-sa') ||
      voices.find((v) => v.lang.toLowerCase().startsWith('ar'));

    utterance.lang = arVoice?.lang || 'ar-SA';
    if (arVoice) utterance.voice = arVoice;
    utterance.rate = 0.98;
    utterance.pitch = 1;

    utterance.onstart = () => options?.onStart?.();
    utterance.onend = () => options?.onEnd?.();
    utterance.onerror = () => options?.onError?.();

    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    options?.onError?.();
    return false;
  }
}
