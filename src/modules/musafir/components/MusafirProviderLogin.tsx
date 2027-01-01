import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Eye,
  EyeOff,
  FlaskConical,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import {
  isRealFirebaseProviderMode,
  sendMusafirProviderPasswordReset,
  signInMusafirProviderWithEmail,
  signInMusafirProviderWithPhone,
} from '../storage/musafirAuth';
import { PROVIDER_TYPE_LABELS, type MusafirProvider } from '../types/musafir';

interface MusafirProviderLoginProps {
  providers: MusafirProvider[];
  allowSandboxLogin: boolean;
  unlinkedAuthUser: User | null;
  onFirebaseSignedIn: (user: User) => void;
  onSandboxLogin: (provider: MusafirProvider) => void;
  onSignOutUnlinked: () => Promise<void> | void;
}

export function MusafirProviderLogin({
  providers,
  allowSandboxLogin,
  unlinkedAuthUser,
  onFirebaseSignedIn,
  onSandboxLogin,
  onSignOutUnlinked,
}: MusafirProviderLoginProps) {
  const [loginMethod, setLoginMethod] = useState<'email' | 'phone'>('phone');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [copiedUid, setCopiedUid] = useState(false);

  const sandboxProviders = providers.filter((p) => !isRealFirebaseProviderMode(p.authLinkMode));

  const handlePasswordReset = async () => {
    setErrorMsg(null);
    setResetNotice(null);
    if (loginMethod !== 'email') {
      setLoginMethod('email');
      setResetNotice({
        tone: 'err',
        text: 'أدخل البريد الإلكتروني المرتبط بحساب المزوّد ثم اضغط زر إرسال رابط تعيين كلمة المرور.',
      });
      return;
    }
    if (!email.trim()) {
      setResetNotice({
        tone: 'err',
        text: 'يرجى إدخال البريد الإلكتروني المرتبط بحساب المزوّد أولاً.',
      });
      return;
    }
    setResetBusy(true);
    try {
      const res = await sendMusafirProviderPasswordReset(email);
      setResetNotice({ tone: res.ok ? 'ok' : 'err', text: res.message });
    } finally {
      setResetBusy(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res =
        loginMethod === 'email'
          ? await signInMusafirProviderWithEmail(email, password)
          : await signInMusafirProviderWithPhone(phone, password);
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      onFirebaseSignedIn(res.user);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyUid = async (uid: string) => {
    try {
      await navigator.clipboard.writeText(uid);
      setCopiedUid(true);
      window.setTimeout(() => setCopiedUid(false), 2000);
    } catch {
      setCopiedUid(false);
    }
  };

  // Authenticated via Firebase Auth, but UID is not yet linked to a provider record
  if (unlinkedAuthUser) {
    return (
      <div className="max-w-lg mx-auto rounded-2xl border border-amber-200 dark:border-amber-900/70 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
              الحساب غير مرتبط بسجل مزوّد بعد
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              تم تسجيل الدخول بنجاح عبر Firebase Auth، لكن لا يوجد مزوّد مسجّل بهذا المعرّف (<span className="font-mono-tabular">ownerUid</span>).
              اطلب من مشرف المنصة ربط المعرّف أدناه داخل تبويب «إدارة المزوّدين والحسابات».
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              معرّف المزوّد (ownerUid)
            </div>
            <div className="font-mono-tabular text-xs font-extrabold text-slate-900 dark:text-white truncate" dir="ltr">
              {unlinkedAuthUser.uid}
            </div>
            {unlinkedAuthUser.email && (
              <div className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400 truncate" dir="ltr">
                {unlinkedAuthUser.email}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              void handleCopyUid(unlinkedAuthUser.uid);
            }}
            className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1 shrink-0 cursor-pointer"
          >
            {copiedUid ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedUid ? 'تم النسخ' : 'نسخ UID'}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            void onSignOutUnlinked();
          }}
          className="w-full min-h-[44px] rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>تسجيل الخروج</span>
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-lg mx-auto space-y-4">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
        {/* Heading */}
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white">
              بوابة دخول المزوّدين — مسافر
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              دخول مستقل تماماً عن جلسة الركاب في عدن لعرض وإدارة رحلاتك وطلباتك فقط.
            </p>
          </div>
        </div>

        {/* Method Tabs */}
        <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="طريقة تسجيل دخول المزوّد">
          <button
            type="button"
            role="tab"
            aria-selected={loginMethod === 'phone'}
            onClick={() => {
              setLoginMethod('phone');
              setErrorMsg(null);
            }}
            className={`min-h-[44px] rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              loginMethod === 'phone'
                ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Phone className="w-4 h-4" />
            <span>رقم الهاتف</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={loginMethod === 'email'}
            onClick={() => {
              setLoginMethod('email');
              setErrorMsg(null);
            }}
            className={`min-h-[44px] rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              loginMethod === 'email'
                ? 'bg-teal-700 text-white border-teal-700 dark:bg-teal-600 dark:border-teal-600'
                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Mail className="w-4 h-4" />
            <span>البريد الإلكتروني</span>
          </button>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs font-semibold text-rose-800 dark:text-rose-200 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          {loginMethod === 'phone' ? (
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                رقم الهاتف المضاف للمزوّد
              </label>
              <input
                type="tel"
                required
                autoComplete="tel"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="770000000 أو +967770000000"
                className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm font-mono-tabular text-slate-900 dark:text-white"
              />
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                البريد الإلكتروني لحساب المزوّد
              </label>
              <input
                type="email"
                required
                autoComplete="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="office@example.com"
                className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              كلمة السر أو رقم السر
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="أدخل كلمة السر أو رقم السر"
                className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-10 pl-10 text-sm font-mono-tabular text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'إخفاء كلمة أو رقم السر' : 'إظهار كلمة أو رقم السر'}
                className="absolute left-3 top-1/2 -translate-y-1/2 p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[46px] rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-sm font-bold disabled:opacity-60 cursor-pointer transition-colors"
          >
            {submitting ? 'جارٍ التحقق عبر Firebase Auth...' : 'دخول لحساب المزوّد'}
          </button>

          <div className="space-y-2 pt-0.5">
            <button
              type="button"
              disabled={resetBusy}
              onClick={() => {
                void handlePasswordReset();
              }}
              className="w-full min-h-[42px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-teal-800 dark:text-teal-300 flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>
                {resetBusy
                  ? 'جارٍ إرسال الرابط...'
                  : 'إرسال رابط تعيين / إعادة تعيين كلمة المرور'}
              </span>
            </button>
            {resetNotice && (
              <div
                role="status"
                className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                  resetNotice.tone === 'ok'
                    ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                    : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                }`}
              >
                {resetNotice.text}
              </div>
            )}
          </div>
        </form>

        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>
            تُدار جلسة المزوّد عبر مثيل مصادقة منفصل؛ تسجيل الخروج هنا لا يؤثر على حسابك في مشاوير عدن.
          </span>
        </div>
      </div>

      {/* Explicit Sandbox Testing Shortcut (Never overrides Firebase Auth in prod) */}
      {allowSandboxLogin && sandboxProviders.length > 0 && (
        <div className="rounded-2xl border border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/15 p-4 space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-amber-900 dark:text-amber-300">
            <FlaskConical className="w-4 h-4" />
            <span>وضع التجربة المحلي (local_sandbox) — للفحص فقط</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {sandboxProviders.slice(0, 4).map((prov) => (
              <button
                key={prov.id}
                type="button"
                onClick={() => onSandboxLogin(prov)}
                className="min-h-[42px] px-3 rounded-xl border border-amber-200 dark:border-amber-900/70 bg-white dark:bg-slate-900 text-right hover:border-amber-500 cursor-pointer"
              >
                <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {prov.name}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {PROVIDER_TYPE_LABELS[prov.providerType]} · {prov.username}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
