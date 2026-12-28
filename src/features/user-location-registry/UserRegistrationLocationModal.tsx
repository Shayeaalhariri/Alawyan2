import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  Monitor,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { formatFirestoreErrorMessageAr } from '../../lib/firebase';
import { ROLE_LABELS, type UserProfile } from '../../types';
import { fetchUserRegistrationLocation } from './registrationLocationService';
import {
  PERMISSION_STATUS_LABELS,
  type UserRegistrationLocationRecord,
} from './types';

export interface UserRegistrationLocationModalProps {
  currentUser: UserProfile;
  targetUser: UserProfile;
  isOnline: boolean;
  onClose: () => void;
}

function formatCapturedAt(value: unknown): string {
  if (!value) return 'غير متوفر';
  try {
    let date: Date | null = null;
    if (value instanceof Date) {
      date = value;
    } else if (
      typeof value === 'object' &&
      value !== null &&
      'toDate' in value &&
      typeof (value as { toDate?: unknown }).toDate === 'function'
    ) {
      date = (value as { toDate: () => Date }).toDate();
    } else if (typeof value === 'string' || typeof value === 'number') {
      const parsed = new Date(value);
      if (!Number.isNaN(parsed.getTime())) {
        date = parsed;
      }
    }
    if (!date || Number.isNaN(date.getTime())) return 'غير متوفر';
    return new Intl.DateTimeFormat('ar-YE', {
      dateStyle: 'medium',
      timeStyle: 'medium',
    }).format(date);
  } catch {
    return 'غير متوفر';
  }
}

export const UserRegistrationLocationModal: React.FC<UserRegistrationLocationModalProps> = ({
  currentUser,
  targetUser,
  isOnline,
  onClose,
}) => {
  const isSuperAdmin = currentUser.role === 'super_admin';
  const [loading, setLoading] = useState(true);
  const [record, setRecord] = useState<UserRegistrationLocationRecord | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedCoords, setCopiedCoords] = useState(false);

  useEffect(() => {
    if (!isSuperAdmin) return;
    let cancelled = false;

    const load = async () => {
      setLoading(true);
      setErrorMsg(null);
      if (!isOnline) {
        setLoading(false);
        return;
      }
      try {
        const result = await fetchUserRegistrationLocation(targetUser.uid);
        if (!cancelled) {
          setRecord(result);
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(
            formatFirestoreErrorMessageAr(err, 'تعذر تحميل سجل موقع التسجيل حالياً.')
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [isSuperAdmin, isOnline, targetUser.uid]);

  if (!isSuperAdmin) {
    return null;
  }

  const hasCoordinates =
    record !== null &&
    record.permissionStatus === 'granted' &&
    record.lat !== null &&
    record.lng !== null;

  const coordsText = hasCoordinates
    ? `${record.lat!.toFixed(6)}, ${record.lng!.toFixed(6)}`
    : '';

  const mapsUrl = hasCoordinates
    ? `https://maps.google.com/?q=${record.lat},${record.lng}`
    : '';

  const handleCopyCoords = async () => {
    if (!coordsText) return;
    try {
      await navigator.clipboard.writeText(coordsText);
      setCopiedCoords(true);
      window.setTimeout(() => setCopiedCoords(false), 2000);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const statusMeta = record ? PERMISSION_STATUS_LABELS[record.permissionStatus] : null;

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="موقع التسجيل الأولي"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div className="w-full max-w-lg rounded-t-3xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 sm:rounded-3xl sm:p-6 max-h-[90vh] overflow-y-auto">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
              <MapPin className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                موقع التسجيل الأولي
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                سجل ثابت ومحصور للمدير العام فقط (غير قابل للتعديل أو العرض للمستخدمين).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Target User Summary */}
        <div className="mb-4 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-700 dark:bg-slate-800/60">
          <div className="font-bold text-slate-900 dark:text-white">
            {targetUser.fullName}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
            {targetUser.phone && (
              <span className="font-mono-tabular" dir="ltr">
                {targetUser.phone}
              </span>
            )}
            <span className="font-semibold text-teal-700 dark:text-teal-300">
              · {ROLE_LABELS[targetUser.role]}
            </span>
          </div>
        </div>

        {!isOnline && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>أنت غير متصل حالياً. يلزم اتصال بالإنترنت لعرض سجل موقع التسجيل.</span>
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center gap-2 py-10 text-xs text-slate-500 dark:text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin text-teal-700 dark:text-teal-400" />
            <span>جاري قراءة سجل موقع التسجيل...</span>
          </div>
        ) : errorMsg ? (
          <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        ) : !isOnline ? null : !record ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center dark:border-slate-700 dark:bg-slate-800/40">
            <MapPin className="mx-auto mb-2 h-6 w-6 text-slate-400" />
            <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
              لا يوجد موقع تسجيل مسجّل لهذا الحساب
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              غالباً تم إنشاء هذا الحساب قبل تفعيل ميزة التقاط موقع التسجيل الأولي أو لم تكتمل عملية المزامنة بعد.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Permission Status & Timestamp */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  حالة إذن الموقع
                </span>
                {statusMeta && (
                  <span
                    className={`inline-flex items-center rounded-lg border px-2.5 py-1 text-[11px] font-bold ${statusMeta.badgeClass}`}
                  >
                    {statusMeta.label}
                  </span>
                )}
              </div>
              {statusMeta && (
                <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  {statusMeta.description}
                </p>
              )}
              <div className="mt-3 flex items-center gap-1.5 border-t border-slate-100 pt-2.5 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
                <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span>تاريخ ووقت الالتقاط:</span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {formatCapturedAt(record.capturedAt)}
                </span>
              </div>
            </div>

            {/* Coordinates & Google Maps link */}
            {hasCoordinates ? (
              <div className="rounded-2xl border border-teal-200 bg-teal-50/50 p-3.5 dark:border-teal-800/70 dark:bg-teal-950/30">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-semibold text-teal-800 dark:text-teal-300">
                      الإحداثيات الجغرافية (Latitude, Longitude)
                    </div>
                    <div
                      dir="ltr"
                      className="mt-0.5 font-mono-tabular text-sm font-extrabold text-slate-900 dark:text-white"
                    >
                      {coordsText}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyCoords}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-teal-300 bg-white px-2.5 py-1.5 text-xs font-bold text-teal-800 hover:bg-teal-50 dark:border-teal-700 dark:bg-slate-900 dark:text-teal-300 dark:hover:bg-teal-950/60 cursor-pointer"
                  >
                    {copiedCoords ? (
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

                {record.accuracyMeters !== null && (
                  <div className="mt-2 text-xs text-slate-700 dark:text-slate-300">
                    دقة التحديد:{' '}
                    <span className="font-mono-tabular font-bold" dir="ltr">
                      ±{Math.round(record.accuracyMeters)} m
                    </span>
                  </div>
                )}

                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500"
                >
                  <ExternalLink className="h-4 w-4" />
                  <span>فتح الموقع على خرائط Google</span>
                </a>
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
                لا تتوفر إحداثيات جغرافية لهذا السجل نظراً لحالة إذن الموقع المسجلة أعلاه.
              </div>
            )}

            {/* Device & Browser Metadata */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
              <div className="mb-2.5 flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                <Monitor className="h-3.5 w-3.5 text-slate-500" />
                <span>ملخص الجهاز والمتصفح وقت التسجيل</span>
              </div>
              <dl className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-xl bg-white p-2.5 dark:bg-slate-900">
                  <dt className="text-[10px] text-slate-500 dark:text-slate-400">المنصة</dt>
                  <dd className="mt-0.5 font-mono-tabular font-semibold text-slate-900 dark:text-white" dir="ltr">
                    {record.platform}
                  </dd>
                </div>
                <div className="rounded-xl bg-white p-2.5 dark:bg-slate-900">
                  <dt className="text-[10px] text-slate-500 dark:text-slate-400">النظام / المتصفح</dt>
                  <dd className="mt-0.5 font-mono-tabular font-semibold text-slate-900 dark:text-white" dir="ltr">
                    {record.userAgentSummary}
                  </dd>
                </div>
                <div className="rounded-xl bg-white p-2.5 dark:bg-slate-900">
                  <dt className="text-[10px] text-slate-500 dark:text-slate-400">حجم الشاشة</dt>
                  <dd className="mt-0.5 font-mono-tabular font-semibold text-slate-900 dark:text-white" dir="ltr">
                    {record.screenSize}
                  </dd>
                </div>
                <div className="rounded-xl bg-white p-2.5 dark:bg-slate-900">
                  <dt className="flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                    <Globe className="h-3 w-3" />
                    <span>المنطقة الزمنية</span>
                  </dt>
                  <dd className="mt-0.5 font-mono-tabular font-semibold text-slate-900 dark:text-white" dir="ltr">
                    {record.timezone}
                  </dd>
                </div>
                <div className="col-span-2 flex items-center justify-between rounded-xl bg-white px-2.5 py-2 dark:bg-slate-900">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    حالة الاتصال وقت التسجيل
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-800 dark:text-slate-200">
                    {record.onlineStatus ? (
                      <>
                        <Wifi className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>متصل</span>
                      </>
                    ) : (
                      <>
                        <WifiOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                        <span>غير متصل</span>
                      </>
                    )}
                  </span>
                </div>
              </dl>
            </div>
          </div>
        )}

        <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-teal-700 dark:text-teal-400" />
            <span>قراءة مقيدة بالمدير العام فقط</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};
