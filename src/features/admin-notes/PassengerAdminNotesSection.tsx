import React, { useEffect, useState } from 'react';
import { Check, ShieldAlert, Trash2 } from 'lucide-react';
import type { UserProfile } from '../../types';
import {
  dismissAdminNote,
  markAdminNoteRead,
  subscribeMyAdminNotes,
} from './adminNotesService';
import { ADMIN_NOTE_TAG_LABELS, type AdminPassengerNote } from './types';

export interface PassengerAdminNotesSectionProps {
  user: UserProfile;
  onUnreadCountChange?: (count: number) => void;
}

export const PassengerAdminNotesSection: React.FC<PassengerAdminNotesSectionProps> = ({
  user,
  onUnreadCountChange,
}) => {
  const [notes, setNotes] = useState<AdminPassengerNote[]>([]);

  useEffect(() => {
    if (user.role !== 'passenger') {
      setNotes([]);
      onUnreadCountChange?.(0);
      return;
    }
    const unsub = subscribeMyAdminNotes(user, (items) => {
      setNotes(items);
      onUnreadCountChange?.(items.filter((n) => !n.read).length);
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.uid, user.role]);

  if (user.role !== 'passenger' || notes.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2.5">
      {notes.map((note) => {
        const isAlert = note.tag === 'alert';
        return (
          <div
            key={note.id}
            className={`rounded-2xl border p-4 transition-colors ${
              note.read
                ? 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900'
                : isAlert
                ? 'border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30'
                : 'border-teal-300 bg-teal-50/70 dark:border-teal-800 dark:bg-teal-950/30'
            }`}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                    isAlert
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200'
                      : 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-200'
                  }`}
                >
                  <ShieldAlert className="h-4 w-4" />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                      لديك ملاحظة من مسؤول النظام
                    </span>
                    <span
                      className={`text-[11px] font-bold ${
                        isAlert
                          ? 'text-amber-800 dark:text-amber-300'
                          : 'text-teal-800 dark:text-teal-300'
                      }`}
                    >
                      · {ADMIN_NOTE_TAG_LABELS[note.tag]}
                    </span>
                    {!note.read && (
                      <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                        · غير مقروء
                      </span>
                    )}
                  </div>
                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                    {note.body}
                  </p>
                  <p className="font-mono-tabular text-[11px] text-slate-500 dark:text-slate-400">
                    مسؤول النظام ({note.senderName}) ·{' '}
                    {note.createdAt
                      ? new Date(note.createdAt).toLocaleString('ar-YE')
                      : 'الآن'}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2 self-end sm:self-start">
                {!note.read && (
                  <button
                    type="button"
                    onClick={() => void markAdminNoteRead(user, note)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-teal-300 bg-white px-3 text-xs font-bold text-teal-800 hover:bg-teal-50 dark:border-teal-700 dark:bg-slate-800 dark:text-teal-200"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>تحديد كمقروء</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void dismissAdminNote(user, note)}
                  aria-label="إخفاء الملاحظة"
                  title="إخفاء الملاحظة"
                  className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
