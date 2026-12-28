import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Loader2,
  MessageCircle,
  Phone,
  RefreshCw,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { formatFirestoreErrorMessageAr } from '../../lib/firebase';
import type { UserProfile } from '../../types';
import {
  approveVerificationRequest,
  deleteVerificationRequest,
  fetchVerificationRequestsForAdmin,
  rejectVerificationRequest,
} from './manualVerificationService';
import { buildManualWhatsAppUrl, formatVerificationDateAr } from './nationalIdUtils';
import {
  NATIONAL_ID_LIMITS,
  VERIFICATION_STATUS_LABELS,
  type UserVerificationRequest,
  type VerificationRequestStatus,
} from './types';

export interface AdminVerificationRequestsSectionProps {
  currentUser: UserProfile;
  isOnline: boolean;
  onPendingCountChange?: (count: number) => void;
}

export const AdminVerificationRequestsSection: React.FC<AdminVerificationRequestsSectionProps> = ({
  currentUser,
  isOnline,
  onPendingCountChange,
}) => {
  const [requests, setRequests] = useState<UserVerificationRequest[]>([]);
  const [statusFilter, setStatusFilter] = useState<VerificationRequestStatus | 'all'>('pending');
  const [loading, setLoading] = useState(true);
  const [actionUid, setActionUid] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [rejectTarget, setRejectTarget] = useState<UserVerificationRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<UserVerificationRequest | null>(null);
  const [deleteUserProfileOpt, setDeleteUserProfileOpt] = useState(true);
  const [releaseNationalIdOpt, setReleaseNationalIdOpt] = useState(true);
  const isSuperAdmin = currentUser.role === 'super_admin';

  const loadRequests = useCallback(async () => {
    if (!isOnline) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await fetchVerificationRequestsForAdmin('all');
      setRequests(list);
      const pendingCount = list.filter((r) => r.status === 'pending').length;
      onPendingCountChange?.(pendingCount);
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر تحميل طلبات التسجيل الجديدة.'));
    } finally {
      setLoading(false);
    }
  }, [isOnline, onPendingCountChange]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const counts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const r of requests) {
      if (r.status === 'pending') pending += 1;
      else if (r.status === 'approved') approved += 1;
      else if (r.status === 'rejected') rejected += 1;
    }
    return { total: requests.length, pending, approved, rejected };
  }, [requests]);

  const filteredRequests = useMemo(() => {
    if (statusFilter === 'all') return requests;
    return requests.filter((r) => r.status === statusFilter);
  }, [requests, statusFilter]);

  const handleApprove = async (req: UserVerificationRequest) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setActionUid(req.uid);
    try {
      await approveVerificationRequest(currentUser, req);
      setSuccessMsg(`تم قبول وتفعيل حساب ${req.fullName} بنجاح.`);
      await loadRequests();
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر قبول الطلب حالياً.'));
    } finally {
      setActionUid(null);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setActionUid(rejectTarget.uid);
    try {
      await rejectVerificationRequest(currentUser, rejectTarget, rejectReason);
      setSuccessMsg(`تم رفض طلب ${rejectTarget.fullName}.`);
      setRejectTarget(null);
      setRejectReason('');
      await loadRequests();
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر رفض الطلب حالياً.'));
    } finally {
      setActionUid(null);
    }
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTarget || !isSuperAdmin) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setActionUid(deleteTarget.uid);
    try {
      const res = await deleteVerificationRequest(currentUser, deleteTarget, {
        deleteUserProfile: deleteUserProfileOpt,
        releaseNationalId: releaseNationalIdOpt,
      });
      const details: string[] = ['تم حذف طلب التسجيل'];
      if (res.deletedProfile) details.push('ملف المستخدم');
      if (res.releasedPhone) details.push('حجز الهاتف');
      if (res.releasedNationalId) details.push('قيد البطاقة الشخصية');
      setSuccessMsg(`${details.join(' + ')} للحساب (${deleteTarget.fullName}) بنجاح.`);
      setDeleteTarget(null);
      await loadRequests();
    } catch (err) {
      setErrorMsg(formatFirestoreErrorMessageAr(err, 'تعذر حذف طلب التسجيل حالياً.'));
    } finally {
      setActionUid(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 rounded-2xl bg-slate-200/70 dark:bg-slate-800 p-1">
          {(
            [
              ['pending', `قيد المراجعة (${counts.pending})`],
              ['rejected', `المرفوضة (${counts.rejected})`],
              ['approved', `المقبولة (${counts.approved})`],
              ['all', `الكل (${counts.total})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`min-h-[38px] rounded-xl px-3.5 py-1.5 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === key
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={loading || !isOnline}
          onClick={loadRequests}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث الطلبات</span>
        </button>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-800 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {!isOnline && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-900 dark:text-amber-200">
          أنت غير متصل حالياً. يلزم اتصال بالإنترنت لمراجعة طلبات التسجيل الجديدة أو اتخاذ قرار عليها.
        </div>
      )}

      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-14 text-xs text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-teal-700 dark:text-teal-400" />
          <span>جاري تحميل طلبات التسجيل الجديدة...</span>
        </div>
      ) : filteredRequests.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center">
          <Clock className="mx-auto mb-2 h-7 w-7 text-slate-400" />
          <div className="text-sm font-bold text-slate-700 dark:text-slate-200">
            لا توجد طلبات مطابقة في هذا القسم حالياً
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredRequests.map((req) => {
            const statusMeta = VERIFICATION_STATUS_LABELS[req.status];
            const waUrl = buildManualWhatsAppUrl(req.phone, req.fullName);
            const busy = actionUid === req.uid;

            return (
              <div
                key={req.uid}
                className="rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {req.fullName}
                    </h3>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <Clock className="h-3.5 w-3.5" />
                      <span>{formatVerificationDateAr(req.submittedAt, req.submittedAtIso)}</span>
                      <span>·</span>
                      <span>{req.authProvider === 'phone' ? 'هاتف وكلمة مرور' : 'Google'}</span>
                    </div>
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center rounded-lg border px-2.5 py-1 text-[11px] font-bold ${statusMeta.badgeClass}`}
                  >
                    {statusMeta.label}
                  </span>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3">
                    <dt className="flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                      <Phone className="h-3 w-3" />
                      <span>رقم الهاتف (واتساب)</span>
                    </dt>
                    <dd
                      dir="ltr"
                      className="mt-1 font-mono-tabular font-bold text-slate-900 dark:text-white"
                    >
                      {req.phone}
                    </dd>
                  </div>

                  <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 p-3">
                    <dt className="flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                      <CreditCard className="h-3 w-3" />
                      <span>رقم البطاقة الشخصية</span>
                    </dt>
                    <dd
                      dir={req.nationalId ? 'ltr' : 'rtl'}
                      className={
                        req.nationalId
                          ? 'mt-1 font-mono-tabular font-bold text-slate-900 dark:text-white'
                          : 'mt-1 font-semibold text-slate-500 dark:text-slate-400'
                      }
                    >
                      {req.nationalId || 'غير مرفق'}
                    </dd>
                  </div>
                </dl>

                {req.status === 'rejected' && req.rejectionReason && (
                  <div className="rounded-xl border border-rose-200 dark:border-rose-800/70 bg-rose-50/70 dark:bg-rose-950/30 px-3 py-2 text-xs text-rose-800 dark:text-rose-200">
                    <span className="font-bold">سبب الرفض: </span>
                    <span>{req.rejectionReason}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {req.status !== 'approved' && (
                    <button
                      type="button"
                      disabled={!isOnline || busy}
                      onClick={() => handleApprove(req)}
                      className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      {busy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UserCheck className="h-3.5 w-3.5" />
                      )}
                      <span>قبول</span>
                    </button>
                  )}

                  {req.status !== 'rejected' && (
                    <button
                      type="button"
                      disabled={!isOnline || busy}
                      onClick={() => {
                        setRejectTarget(req);
                        setRejectReason(req.rejectionReason || '');
                      }}
                      className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2 text-xs font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <UserX className="h-3.5 w-3.5" />
                      <span>رفض</span>
                    </button>
                  )}

                  {waUrl && (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50/70 dark:bg-emerald-950/30 px-3.5 py-2 text-xs font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 whitespace-nowrap"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      <span>مراسلة عبر واتساب</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}

                  {isSuperAdmin && req.uid !== currentUser.uid && (
                    <button
                      type="button"
                      disabled={!isOnline || busy}
                      onClick={() => {
                        setDeleteTarget(req);
                        setDeleteUserProfileOpt(true);
                        setReleaseNationalIdOpt(true);
                      }}
                      title="حذف الشخص وطلب التسجيل (مدير النظام فقط)"
                      className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-bold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>حذف</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Reject Reason Modal */}
      {rejectTarget && (
        <div
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="رفض طلب التسجيل"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleConfirmReject}
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  رفض طلب تسجيل: {rejectTarget.fullName}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  سيظهر سبب الرفض للمستخدم داخل صفحة الانتظار (يمكن تركه فارغاً).
                </p>
              </div>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setRejectTarget(null)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                سبب الرفض (اختياري)
              </label>
              <textarea
                rows={3}
                maxLength={NATIONAL_ID_LIMITS.REJECTION_REASON_MAX}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="مثال: رقم الهاتف غير مرتبط بحساب واتساب أو الاسم غير واضح..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-600"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={actionUid === rejectTarget.uid}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
              >
                {actionUid === rejectTarget.uid && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>تأكيد الرفض</span>
              </button>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                تراجع
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Delete Confirmation Modal (Super Admin Only) */}
      {deleteTarget && isSuperAdmin && (
        <div
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="تأكيد حذف طلب التسجيل والشخص الجديد"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleConfirmDelete}
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                    حذف الشخص: {deleteTarget.fullName}
                  </h3>
                  <p dir="ltr" className="mt-0.5 text-right font-mono-tabular text-xs text-slate-500 dark:text-slate-400">
                    {deleteTarget.phone}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="إغلاق"
                onClick={() => setDeleteTarget(null)}
                className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 p-3.5 text-xs">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteUserProfileOpt}
                  onChange={(e) => setDeleteUserProfileOpt(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-rose-600"
                />
                <span className="text-slate-800 dark:text-slate-200 leading-relaxed">
                  <strong>حذف ملف المستخدم وحجز رقم الهاتف أيضاً</strong> (موصى به لإزالة الحساب من النظام ومنعه من الدخول وتجاوز شاشة الانتظار).
                </span>
              </label>

              {deleteTarget.nationalId && (
                <label className="flex items-start gap-2.5 cursor-pointer pt-1 border-t border-slate-200/80 dark:border-slate-700">
                  <input
                    type="checkbox"
                    checked={releaseNationalIdOpt}
                    onChange={(e) => setReleaseNationalIdOpt(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-rose-600"
                  />
                  <span className="text-slate-800 dark:text-slate-200 leading-relaxed">
                    تحرير رقم البطاقة الشخصية (<span dir="ltr" className="font-mono-tabular">{deleteTarget.nationalId}</span>) ليُسمح بإعادة استخدامه لاحقاً.
                  </span>
                </label>
              )}
            </div>

            <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-[11px] leading-relaxed text-amber-900 dark:text-amber-200">
              {deleteUserProfileOpt
                ? 'تنبيه: هذا الإجراء نهائي ويحذف سجلات Firestore ولا يمكن التراجع عنه. لحذف بيانات تسجيل الدخول من Firebase Authentication أيضاً (عند الحاجة لإعادة تسجيل نفس الهاتف بكلمة مرور جديدة) يتم ذلك من لوحة Firebase Console.'
                : 'تحذير مهم: إبقاء ملف المستخدم مع حذف طلب التحقق سيجعل النظام يتعامل معه كحساب قديم ويسمح له بدخول التطبيق مباشرةً دون شاشة الانتظار!'}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={actionUid === deleteTarget.uid}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
              >
                {actionUid === deleteTarget.uid ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4" />
                )}
                <span>تأكيد الحذف النهائي</span>
              </button>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                تراجع
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
