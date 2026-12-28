import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Loader2,
  MessageCircle,
  Phone,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import {
  formatRemainingCountdown,
  getReverseOtpErrorMessageAr,
  isValidPhoneE164,
  normalizePhoneToE164,
} from './phoneUtils';
import { REVERSE_OTP_LIMITS, type WhatsAppVerificationChallenge } from './types';
import {
  createReverseOtpChallenge,
  ReverseOtpError,
  watchReverseOtpVerification,
} from './whatsappAuthService';

export interface ReverseOtpWhatsAppCardProps {
  /** Pre-filled phone number (optional) */
  initialPhone?: string;
  /** Backend endpoint prefix (defaults to /api/auth/whatsapp/reverse-otp) */
  apiBaseUrl?: string;
  /** Enable read-only Firestore listener alongside HTTP polling */
  enableFirestoreListener?: boolean;
  /** Callback fired strictly after server/webhook confirms verification */
  onVerified?: (result: { challengeId: string; phone: string; verifiedAtMs: number }) => void;
  /** Optional custom heading */
  title?: string;
}

type FlowPhase = 'idle' | 'creating' | 'pending' | 'verified' | 'expired' | 'error';

export const ReverseOtpWhatsAppCard: React.FC<ReverseOtpWhatsAppCardProps> = ({
  initialPhone = '',
  apiBaseUrl,
  enableFirestoreListener = false,
  onVerified,
  title = 'تأكيد رقم الهاتف عبر واتساب (تلقائي)',
}) => {
  const [phoneInput, setPhoneInput] = useState(initialPhone);
  const [phase, setPhase] = useState<FlowPhase>('idle');
  const [challenge, setChallenge] = useState<WhatsAppVerificationChallenge | null>(null);
  const [remainingMs, setRemainingMs] = useState(0);
  const [copiedCode, setCopiedCode] = useState(false);
  const [checkingNow, setCheckingNow] = useState(false);
  const [networkRetryWarning, setNetworkRetryWarning] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [verifiedAtMs, setVerifiedAtMs] = useState<number | null>(null);

  const watcherRef = useRef<{ stop: () => void; checkNow: () => void } | null>(null);
  const createAbortRef = useRef<AbortController | null>(null);

  const stopWatcher = useCallback(() => {
    if (watcherRef.current) {
      watcherRef.current.stop();
      watcherRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopWatcher();
      createAbortRef.current?.abort();
    };
  }, [stopWatcher]);

  // Live 1-second countdown while challenge is pending
  useEffect(() => {
    if (phase !== 'pending' || !challenge) return;
    const tick = () => {
      const next = Math.max(0, challenge.expiresAtMs - Date.now());
      setRemainingMs(next);
      if (next <= 0) {
        stopWatcher();
        setPhase('expired');
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [phase, challenge, stopWatcher]);

  const startWatchingChallenge = useCallback(
    (created: WhatsAppVerificationChallenge) => {
      stopWatcher();
      setNetworkRetryWarning(null);

      watcherRef.current = watchReverseOtpVerification({
        challengeId: created.id,
        expiresAtMs: created.expiresAtMs,
        apiBaseUrl,
        enableFirestoreListener,
        onStatus: (snap) => {
          setCheckingNow(false);
          if (snap.status === 'verified') {
            const ts = snap.verifiedAtMs ?? Date.now();
            setVerifiedAtMs(ts);
            setPhase('verified');
            setNetworkRetryWarning(null);
            onVerified?.({
              challengeId: created.id,
              phone: created.phone,
              verifiedAtMs: ts,
            });
          } else if (snap.status === 'expired') {
            setPhase('expired');
            setNetworkRetryWarning(null);
          }
        },
        onNetworkIssue: (err, consecutiveErrors) => {
          setCheckingNow(false);
          if (
            err.code === 'PERMISSION_DENIED' ||
            err.code === 'UNAUTHENTICATED' ||
            err.code === 'CHALLENGE_NOT_FOUND'
          ) {
            setErrorMsg(err.message);
            setPhase('error');
            return;
          }
          if (consecutiveErrors >= REVERSE_OTP_LIMITS.MAX_CONSECUTIVE_POLL_ERRORS) {
            setNetworkRetryWarning(
              'الشبكة بطيئة جداً حالياً. اضغط «فحص الحالة الآن» بعد إرسال رسالة واتساب لإعادة المحاولة.'
            );
          } else {
            setNetworkRetryWarning(err.message);
          }
        },
        onNetworkRecovered: () => {
          setNetworkRetryWarning(null);
        },
        onExpired: () => {
          setCheckingNow(false);
          setPhase('expired');
        },
      });
    },
    [apiBaseUrl, enableFirestoreListener, onVerified, stopWatcher]
  );

  const handleStartVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setNetworkRetryWarning(null);
    stopWatcher();

    const normalized = normalizePhoneToE164(phoneInput);
    if (!isValidPhoneE164(normalized)) {
      setErrorMsg(getReverseOtpErrorMessageAr('INVALID_PHONE'));
      return;
    }

    createAbortRef.current?.abort();
    const controller = new AbortController();
    createAbortRef.current = controller;

    setPhase('creating');
    try {
      const created = await createReverseOtpChallenge({
        phoneInput: normalized,
        apiBaseUrl,
        signal: controller.signal,
      });
      setChallenge(created);
      setRemainingMs(Math.max(0, created.expiresAtMs - Date.now()));
      setPhase('pending');
      startWatchingChallenge(created);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof ReverseOtpError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg(getReverseOtpErrorMessageAr('UNKNOWN'));
      }
      setPhase('error');
    }
  };

  const handleCopyCode = async () => {
    if (!challenge?.code) return;
    try {
      await navigator.clipboard.writeText(challenge.code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Ignore clipboard failures on restricted WebViews
    }
  };

  const handleManualCheck = () => {
    if (!watcherRef.current || phase !== 'pending') return;
    setCheckingNow(true);
    setNetworkRetryWarning(null);
    watcherRef.current.checkNow();
    window.setTimeout(() => setCheckingNow(false), 2500);
  };

  const handleReset = () => {
    stopWatcher();
    createAbortRef.current?.abort();
    setChallenge(null);
    setRemainingMs(0);
    setNetworkRetryWarning(null);
    setErrorMsg(null);
    setVerifiedAtMs(null);
    setPhase('idle');
  };

  return (
    <div
      dir="rtl"
      className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-6"
    >
      <div className="mb-4 flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
          <MessageCircle className="h-5 w-5" />
        </div>
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">{title}</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            أرسل رمز التحقق لمرة واحدة إلى رقم واتساب الرسمي، وسيتم التوثيق تلقائياً عبر الخادم.
          </p>
        </div>
      </div>

      {errorMsg && (
        <div className="mb-4 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {phase === 'verified' && challenge && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 text-center dark:border-emerald-800 dark:bg-emerald-950/40">
            <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-600 dark:text-emerald-400" />
            <div className="text-sm font-extrabold text-emerald-900 dark:text-emerald-200">
              تم توثيق رقم الهاتف بنجاح
            </div>
            <div
              dir="ltr"
              className="mt-1 font-mono-tabular text-xs font-bold text-emerald-800 dark:text-emerald-300"
            >
              {challenge.phone}
            </div>
            {verifiedAtMs && (
              <div className="mt-1 text-[11px] text-emerald-700/80 dark:text-emerald-400/80">
                وقت التأكيد:{' '}
                {new Intl.DateTimeFormat('ar-YE', { timeStyle: 'medium' }).format(
                  new Date(verifiedAtMs)
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="min-h-[42px] w-full rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            توثيق رقم آخر
          </button>
        </div>
      )}

      {(phase === 'idle' || phase === 'creating' || phase === 'error') && (
        <form onSubmit={handleStartVerification} className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
              رقم الهاتف المرتبط بواتساب
            </label>
            <div className="relative">
              <Phone className="absolute right-3.5 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type="tel"
                dir="ltr"
                required
                disabled={phase === 'creating'}
                placeholder="771234567"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                className="min-h-[46px] w-full rounded-xl border border-slate-300 bg-slate-50 py-3 pl-4 pr-10 font-mono-tabular text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={phase === 'creating'}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-xs font-bold text-white shadow-sm transition-colors hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500 cursor-pointer"
          >
            {phase === 'creating' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>جاري إنشاء رمز التحقق...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" />
                <span>إنشاء رمز التحقق عبر واتساب</span>
              </>
            )}
          </button>
        </form>
      )}

      {phase === 'pending' && challenge && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-teal-200 bg-teal-50/60 p-4 dark:border-teal-800/70 dark:bg-teal-950/30">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-teal-800 dark:text-teal-300">
                رمز التحقق الخاص بك
              </span>
              <span className="inline-flex items-center gap-1 rounded-lg bg-white/90 px-2 py-0.5 font-mono-tabular text-[11px] font-bold text-slate-800 dark:bg-slate-900 dark:text-slate-200">
                <Clock className="h-3 w-3 text-teal-700 dark:text-teal-400" />
                <span dir="ltr">{formatRemainingCountdown(remainingMs)}</span>
              </span>
            </div>

            <div className="mt-2 flex items-center justify-between gap-2">
              <span
                dir="ltr"
                className="font-mono-tabular text-xl font-extrabold tracking-wider text-slate-900 dark:text-white"
              >
                {challenge.code}
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-teal-300 bg-white px-2.5 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-50 dark:border-teal-700 dark:bg-slate-900 dark:text-teal-300 cursor-pointer"
              >
                {copiedCode ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    <span>تم النسخ</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>نسخ</span>
                  </>
                )}
              </button>
            </div>

            <a
              href={challenge.waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-xs font-bold text-white shadow-sm transition-colors hover:bg-emerald-700"
            >
              <ExternalLink className="h-4 w-4" />
              <span>فتح واتساب وإرسال الرمز</span>
            </a>
          </div>

          {networkRetryWarning && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <WifiOff className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{networkRetryWarning}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
            <div className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-700 dark:text-teal-400" />
              <span>بانتظار وصول رسالتك إلى واتساب الرسمي...</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={checkingNow}
              onClick={handleManualCheck}
              className="flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingNow ? 'animate-spin' : ''}`} />
              <span>فحص الحالة الآن</span>
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="min-h-[42px] rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}

      {phase === 'expired' && (
        <div className="space-y-3 text-center">
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-800 dark:bg-amber-950/30">
            <Clock className="mx-auto mb-2 h-6 w-6 text-amber-600 dark:text-amber-400" />
            <div className="text-sm font-extrabold text-amber-900 dark:text-amber-200">
              انتهت صلاحية رمز التحقق
            </div>
            <p className="mt-1 text-xs text-amber-800/80 dark:text-amber-300/80">
              يمكنك إنشاء رمز جديد فوراً والمحاولة مجدداً.
            </p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="min-h-[44px] w-full rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 cursor-pointer"
          >
            طلب رمز تحقق جديد
          </button>
        </div>
      )}

      <div className="mt-4 flex items-center gap-1.5 border-t border-slate-100 pt-3 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" />
        <span>التأكيد يتم حصرياً عبر الخادم عند استلام رسالة واتساب (لا يوجد توثيق ذاتي من المتصفح).</span>
      </div>
    </div>
  );
};
