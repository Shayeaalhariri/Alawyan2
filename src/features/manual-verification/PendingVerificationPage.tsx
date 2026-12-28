import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellOff,
  CheckCircle2,
  ChevronDown,
  Clock,
  CreditCard,
  ExternalLink,
  Loader2,
  LogOut,
  MessageCircle,
  Phone,
  RefreshCw,
  ShieldCheck,
  User as UserIcon,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo';
import { buildSupportWhatsAppUrl, formatVerificationDateAr } from './nationalIdUtils';
import {
  getValidSupportJoinLink,
  resolveSupportWhatsAppContacts,
  type SupportWhatsAppContact,
} from './supportContacts';
import { VERIFICATION_STATUS_LABELS, type UserVerificationRequest } from './types';

export interface PendingVerificationPageProps {
  request: UserVerificationRequest;
  isOnline: boolean;
  onRefresh: () => Promise<void>;
  onSignOut: () => void;
  fallbackSupportPhone?: string;
  supportContactsOverride?: SupportWhatsAppContact[];
  joinLinkOverride?: string;
  joinLabelOverride?: string;
}

type BrowserNotifState = 'default' | 'granted' | 'denied' | 'unsupported';

function getInitialNotifPermission(): BrowserNotifState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export const PendingVerificationPage: React.FC<PendingVerificationPageProps> = ({
  request,
  isOnline,
  onRefresh,
  onSignOut,
  fallbackSupportPhone,
  supportContactsOverride,
  joinLinkOverride,
  joinLabelOverride,
}) => {
  const [refreshing, setRefreshing] = useState(false);
  const [notifState, setNotifState] = useState<BrowserNotifState>(getInitialNotifPermission);
  const [requestingNotif, setRequestingNotif] = useState(false);
  const [showWaMenu, setShowWaMenu] = useState(false);
  const waMenuRef = useRef<HTMLDivElement | null>(null);

  const supportContacts = useMemo(
    () =>
      resolveSupportWhatsAppContacts(fallbackSupportPhone, supportContactsOverride)
        .map((contact) => ({
          ...contact,
          url: buildSupportWhatsAppUrl(contact.phone, request),
        }))
        .filter((contact): contact is typeof contact & { url: string } => Boolean(contact.url)),
    [fallbackSupportPhone, supportContactsOverride, request]
  );

  const joinLink = useMemo(
    () => getValidSupportJoinLink(joinLinkOverride, joinLabelOverride),
    [joinLinkOverride, joinLabelOverride]
  );

  useEffect(() => {
    if (!showWaMenu) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (waMenuRef.current && !waMenuRef.current.contains(e.target as Node)) {
        setShowWaMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowWaMenu(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showWaMenu]);

  const isRejected = request.status === 'rejected';
  const statusMeta = VERIFICATION_STATUS_LABELS[request.status];

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const handleRequestNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifState('unsupported');
      return;
    }
    setRequestingNotif(true);
    try {
      const result = await Notification.requestPermission();
      setNotifState(result);
    } catch {
      setNotifState(Notification.permission);
    } finally {
      setRequestingNotif(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 sm:p-6"
    >
      <div className="w-full max-w-xl rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <BrandLogo size="md" showSubtitle />
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>خروج</span>
          </button>
        </div>

        {!isOnline && (
          <div className="flex items-center gap-2 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>أنت غير متصل حالياً. بيانات طلبك محفوظة على جهازك وسيتم تحديث الحالة تلقائياً فور عودة الإنترنت.</span>
          </div>
        )}

        {/* Main Status Banner */}
        {isRejected ? (
          <div className="rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/40 p-5 text-center space-y-2.5">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300">
              <XCircle className="h-7 w-7" />
            </div>
            <h1 className="text-lg font-extrabold text-rose-900 dark:text-rose-200">
              تم رفض طلب تسجيل حسابك
            </h1>
            <p className="text-xs leading-relaxed text-rose-800 dark:text-rose-300">
              تمت مراجعة طلبك ولم يتم قبوله حالياً. يرجى التواصل مع الإدارة عبر واتساب للتوضيح أو التحقق من البيانات.
            </p>
            {request.rejectionReason && (
              <div className="mt-2 rounded-xl border border-rose-300/70 dark:border-rose-700 bg-white/90 dark:bg-slate-900/80 p-3 text-right text-xs text-rose-900 dark:text-rose-200">
                <span className="font-bold">سبب الرفض: </span>
                <span>{request.rejectionReason}</span>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 p-5 space-y-3">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300">
                <Clock className="h-6 w-6" />
              </div>
              <div className="space-y-1.5 text-sm leading-relaxed">
                <h1 className="text-base font-extrabold text-slate-900 dark:text-white">
                  تم تسجيل حسابك بنجاح! يرجى الانتظار حتى يتم التأكد من صحة المعلومات.
                </h1>
                <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                  أي معلومات غير صحيحة سيتم رفضها. يجب أن يكون رقم الهاتف مرتبطاً بالواتساب.
                </p>
                <p className="text-xs text-slate-700 dark:text-slate-300">
                  سيتم الرد عليكم عبر الواتساب أو من خلال هذه الصفحة.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Primary Top WhatsApp Contact Action (Always Dropdown with Added Numbers) */}
        {supportContacts.length > 0 && (
          <div ref={waMenuRef} className="relative">
            <button
              type="button"
              aria-expanded={showWaMenu}
              aria-haspopup="menu"
              onClick={() => setShowWaMenu((prev) => !prev)}
              className="w-full inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-emerald-600 hover:bg-emerald-700 px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors cursor-pointer"
            >
              <MessageCircle className="h-4.5 w-4.5 shrink-0" />
              <span>الانضمام عبر الواتساب</span>
              <ChevronDown
                className={`h-4 w-4 shrink-0 transition-transform ${showWaMenu ? 'rotate-180' : ''}`}
              />
            </button>

            {showWaMenu && (
              <div
                role="menu"
                className="mt-2 rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 p-1.5 shadow-lg space-y-1"
              >
                {supportContacts.map((contact) => (
                  <a
                    key={contact.id}
                    role="menuitem"
                    href={contact.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setShowWaMenu(false)}
                    className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <MessageCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="truncate">{contact.label}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span dir="ltr" className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                        {contact.phone}
                      </span>
                      <ExternalLink className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    </div>
                  </a>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Registered Summary Card */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-700/80">
            <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
              ملخص بياناتك المسجلة
            </h2>
            <span
              className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11px] font-bold ${statusMeta.badgeClass}`}
            >
              {statusMeta.label}
            </span>
          </div>

          <dl className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-3 rounded-xl bg-white dark:bg-slate-900 px-3.5 py-2.5">
              <dt className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                <UserIcon className="h-3.5 w-3.5" />
                <span>الاسم الكامل</span>
              </dt>
              <dd className="font-bold text-slate-900 dark:text-white">{request.fullName}</dd>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl bg-white dark:bg-slate-900 px-3.5 py-2.5">
              <dt className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                <Phone className="h-3.5 w-3.5" />
                <span>رقم الهاتف المرتبط بالواتساب</span>
              </dt>
              <dd
                dir="ltr"
                className="font-mono-tabular font-bold text-slate-900 dark:text-white"
              >
                {request.phone}
              </dd>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl bg-white dark:bg-slate-900 px-3.5 py-2.5">
              <dt className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                <CreditCard className="h-3.5 w-3.5" />
                <span>رقم البطاقة الشخصية</span>
              </dt>
              <dd
                dir={request.nationalId ? 'ltr' : 'rtl'}
                className={
                  request.nationalId
                    ? 'font-mono-tabular font-bold text-slate-900 dark:text-white'
                    : 'font-semibold text-slate-500 dark:text-slate-400'
                }
              >
                {request.nationalId || 'لم يتم الإرفاق'}
              </dd>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl bg-white dark:bg-slate-900 px-3.5 py-2.5">
              <dt className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                <Clock className="h-3.5 w-3.5" />
                <span>تاريخ التسجيل</span>
              </dt>
              <dd className="font-semibold text-slate-700 dark:text-slate-200">
                {formatVerificationDateAr(request.submittedAt, request.submittedAtIso)}
              </dd>
            </div>
          </dl>
        </div>

        {/* Browser Notification Permission Prompt */}
        {!isRejected && (
          <div className="rounded-2xl border border-teal-200 dark:border-teal-800/70 bg-teal-50/50 dark:bg-teal-950/30 p-4">
            {notifState === 'granted' ? (
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>الإشعارات مفعّلة — سيصلك تنبيه فوري عند قبول أو رفض حسابك.</span>
              </div>
            ) : notifState === 'denied' ? (
              <div className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300">
                <BellOff className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                <span>
                  إشعارات المتصفح محظورة حالياً. يمكنك تفعيلها من إعدادات المتصفح، كما تتحدث هذه الصفحة تلقائياً عند القرار.
                </span>
              </div>
            ) : notifState === 'unsupported' ? (
              <div className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                <span>
                  متصفحك الحالي لا يدعم إشعارات النظام؛ ستُحدّث هذه الصفحة تلقائياً عند قبول أو رفض حسابك.
                </span>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2 text-xs text-teal-900 dark:text-teal-200">
                  <Bell className="mt-0.5 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-400" />
                  <span>
                    فعّل الإشعارات ليصلك تنبيه فوري فور مراجعة طلبك وقبول أو رفض حسابك.
                  </span>
                </div>
                <button
                  type="button"
                  disabled={requestingNotif}
                  onClick={handleRequestNotifications}
                  className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-bold text-white disabled:opacity-60 cursor-pointer"
                >
                  {requestingNotif ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Bell className="h-3.5 w-3.5" />
                  )}
                  <span>تفعيل الإشعارات</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Optional Secondary Join Link (only if configured with a valid https:// URL) */}
        {joinLink && (
          <a
            href={joinLink.url}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 px-4 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-300 transition-colors"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            <span>{joinLink.label}</span>
          </a>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
            <span>
              {isRejected
                ? 'يمكنك تحديث الحالة للتأكد من أي تعديل إداري.'
                : 'بياناتك محفوظة ولن يُطلب منك إعادة التسجيل.'}
            </span>
          </div>

          <button
            type="button"
            disabled={refreshing || !isOnline}
            onClick={handleRefresh}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>تحديث الحالة</span>
          </button>
        </div>
      </div>
    </div>
  );
};
