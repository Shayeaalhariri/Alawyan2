import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, MessageSquarePlus, Send, ShieldAlert, X } from 'lucide-react';
import type { UserProfile } from '../../types';
import { sendAdminPassengerNote } from './adminNotesService';
import {
  ADMIN_NOTE_TAG_LABELS,
  MAX_ADMIN_NOTE_LENGTH,
  MIN_ADMIN_NOTE_LENGTH,
  type AdminNoteTag,
} from './types';

export interface AdminNoteComposerModalProps {
  currentUser: UserProfile;
  targetPassenger: UserProfile;
  isOnline: boolean;
  onClose: () => void;
  onSent?: (message: string) => void;
}

export const AdminNoteComposerModal: React.FC<AdminNoteComposerModalProps> = ({
  currentUser,
  targetPassenger,
  isOnline,
  onClose,
  onSent,
}) => {
  const [tag, setTag] = useState<AdminNoteTag>('note');
  const [body, setBody] = useState('');
  const [step, setStep] = useState<'compose' | 'confirm'>('compose');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const trimmed = body.trim();
  const isValidBody =
    trimmed.length >= MIN_ADMIN_NOTE_LENGTH && trimmed.length <= MAX_ADMIN_NOTE_LENGTH;

  const handleProceedConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!isOnline) {
      setErrorMsg('لا يمكن إرسال الملاحظة دون اتصال نشط بالإنترنت.');
      return;
    }
    if (!isValidBody) {
      setErrorMsg(
        `يرجى إدخال نص ملاحظة بين ${MIN_ADMIN_NOTE_LENGTH} و${MAX_ADMIN_NOTE_LENGTH} حرفاً.`
      );
      return;
    }
    setStep('confirm');
  };

  const handleFinalSend = async () => {
    setSending(true);
    setErrorMsg(null);
    try {
      await sendAdminPassengerNote(currentUser, targetPassenger, { body: trimmed, tag });
      onSent?.(`تم إرسال ملاحظة النظام إلى الراكب ${targetPassenger.fullName} بنجاح.`);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إرسال الملاحظة حالياً.');
      setStep('compose');
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="إرسال ملاحظة للراكب"
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div className="w-full max-w-lg rounded-t-3xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-slate-900 sm:rounded-3xl sm:p-6">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
              <MessageSquarePlus className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                إرسال ملاحظة للراكب
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                رسالة نظام خاصة تظهر في إشعارات هذا الراكب فقط.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Target Passenger Summary */}
        <div className="mb-4 rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-700 dark:bg-slate-800/60">
          <div className="font-bold text-slate-900 dark:text-white">
            المستلم: {targetPassenger.fullName}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
            {targetPassenger.phone && (
              <span className="font-mono-tabular" dir="ltr">
                {targetPassenger.phone}
              </span>
            )}
            <span className="font-semibold text-teal-700 dark:text-teal-300">· حساب راكب</span>
          </div>
        </div>

        {!isOnline && (
          <div className="mb-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>أنت غير متصل حالياً. يلزم اتصال بالإنترنت لإرسال الملاحظة للراكب.</span>
          </div>
        )}

        {errorMsg && (
          <div className="mb-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {step === 'compose' ? (
          <form onSubmit={handleProceedConfirm} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-bold text-slate-700 dark:text-slate-300">
                نوع الرسالة (اختياري)
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(['note', 'alert'] as AdminNoteTag[]).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setTag(opt)}
                    className={`min-h-[42px] rounded-xl border px-3 text-xs font-bold transition ${
                      tag === opt
                        ? opt === 'alert'
                          ? 'border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200'
                          : 'border-teal-700 bg-teal-50 text-teal-900 dark:bg-teal-950/50 dark:text-teal-200'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {ADMIN_NOTE_TAG_LABELS[opt]}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label className="font-bold text-slate-700 dark:text-slate-300">
                  نص الملاحظة
                </label>
                <span className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                  {trimmed.length}/{MAX_ADMIN_NOTE_LENGTH}
                </span>
              </div>
              <textarea
                rows={4}
                required
                minLength={MIN_ADMIN_NOTE_LENGTH}
                maxLength={MAX_ADMIN_NOTE_LENGTH}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="اكتب ملاحظة واضحة ومختصرة تظهر للراكب داخل مركز الإشعارات..."
                className="w-full resize-none rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="submit"
                disabled={!isOnline || !isValidBody}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-teal-800 px-4 text-sm font-bold text-white transition hover:bg-teal-700 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>مراجعة وتأكيد الإرسال</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                إلغاء
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 text-xs dark:border-amber-700 dark:bg-amber-950/40">
              <div className="mb-1 flex items-center gap-1.5 font-extrabold text-amber-900 dark:text-amber-200">
                <ShieldAlert className="h-4 w-4" />
                <span>تأكيد قبل الإرسال النهائي ({ADMIN_NOTE_TAG_LABELS[tag]})</span>
              </div>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800 dark:text-slate-100">
                {trimmed}
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={sending || !isOnline}
                onClick={() => void handleFinalSend()}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-teal-800 px-4 text-sm font-bold text-white transition hover:bg-teal-700 disabled:opacity-50"
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span>{sending ? 'جاري الإرسال...' : 'تأكيد الإرسال الآن'}</span>
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => setStep('compose')}
                className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                تعديل
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
