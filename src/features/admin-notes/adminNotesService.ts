import { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import type { UserProfile } from '../../types';
import {
  MAX_ADMIN_NOTE_LENGTH,
  MIN_ADMIN_NOTE_LENGTH,
  type AdminNoteTag,
  type AdminPassengerNote,
} from './types';

const VALID_ID_RE = /^[a-zA-Z0-9_\-]{1,128}$/;
const ADMIN_NOTES_CHANGED_EVENT = 'alawayn:admin-notes-changed';
const COLLECTION_NAME = 'admin_passenger_notes';

function cacheKey(uid: string): string {
  return `alawayn_admin_notes_v1_${uid}`;
}

function readCachedNotes(uid: string): AdminPassengerNote[] {
  if (typeof window === 'undefined' || !uid) return [];
  try {
    const raw = window.localStorage.getItem(cacheKey(uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AdminPassengerNote[]) : [];
  } catch {
    return [];
  }
}

function writeCachedNotes(uid: string, notes: AdminPassengerNote[]): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(cacheKey(uid), JSON.stringify(notes.slice(0, 50)));
  } catch {
    // ignore storage quota errors without blocking UI
  }
}

function notifyChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(ADMIN_NOTES_CHANGED_EVENT));
  }
}

function parseTimestamp(val: unknown): string {
  const ts = val as { toDate?: () => Date } | undefined;
  if (ts && typeof ts.toDate === 'function') {
    return ts.toDate().toISOString();
  }
  return typeof val === 'string' ? val : '';
}

function normalizeDoc(raw: Record<string, unknown>, id: string): AdminPassengerNote {
  const tag: AdminNoteTag = raw.tag === 'alert' ? 'alert' : 'note';
  return {
    id: String(raw.id ?? id),
    senderUid: String(raw.senderUid ?? ''),
    senderName: String(raw.senderName ?? 'مسؤول النظام'),
    senderRole: 'admin',
    recipientUid: String(raw.recipientUid ?? ''),
    recipientRole: 'passenger',
    body: String(raw.body ?? ''),
    tag,
    read: Boolean(raw.read),
    readAt: String(raw.readAt ?? ''),
    createdAt: parseTimestamp(raw.createdAt),
    updatedAt: parseTimestamp(raw.updatedAt),
  };
}

function sortNotesDesc(items: AdminPassengerNote[]): AdminPassengerNote[] {
  return [...items].sort((a, b) => {
    const ta = new Date(a.createdAt || 0).getTime();
    const tb = new Date(b.createdAt || 0).getTime();
    return tb - ta;
  });
}

function sanitizeText(input: string, maxLen: number): string {
  return input.trim().replace(/\s+/g, ' ').slice(0, maxLen);
}

/**
 * Strictly admin-only creator for passenger system notes.
 * Enforces online/auth/role checks client-side; Firestore rules enforce server-side.
 */
export async function sendAdminPassengerNote(
  sender: UserProfile,
  targetPassenger: UserProfile,
  input: { body: string; tag: AdminNoteTag }
): Promise<AdminPassengerNote> {
  if (!navigator.onLine || !auth.currentUser) {
    throw new Error('يتطلب إرسال الملاحظة اتصالاً نشطاً بالإنترنت وجلسة مسؤول موثّقة.');
  }
  if (sender.role !== 'super_admin' || sender.status !== 'active') {
    throw new Error('هذه الصلاحية مقتصرة على حسابات مسؤول النظام النشطة فقط.');
  }
  if (targetPassenger.role !== 'passenger') {
    throw new Error('يمكن إرسال ملاحظات النظام هنا لحسابات الركاب فقط.');
  }
  const recipientUid = targetPassenger.uid;
  const senderUid = auth.currentUser.uid;
  if (!VALID_ID_RE.test(recipientUid) || !VALID_ID_RE.test(senderUid)) {
    throw new Error('معرّف المستخدم غير صالح.');
  }
  if (recipientUid === senderUid) {
    throw new Error('لا يمكن إرسال ملاحظة إلى نفس الحساب.');
  }

  const body = sanitizeText(input.body, MAX_ADMIN_NOTE_LENGTH);
  if (body.length < MIN_ADMIN_NOTE_LENGTH) {
    throw new Error(`يرجى كتابة نص ملاحظة لا يقل عن ${MIN_ADMIN_NOTE_LENGTH} أحرف.`);
  }
  if (input.body.trim().length > MAX_ADMIN_NOTE_LENGTH) {
    throw new Error(`الحد الأقصى لنص الملاحظة هو ${MAX_ADMIN_NOTE_LENGTH} حرفاً.`);
  }

  const tag: AdminNoteTag = input.tag === 'alert' ? 'alert' : 'note';
  const senderName = sanitizeText(sender.fullName || 'مسؤول النظام', 100) || 'مسؤول النظام';
  const id = `anote_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

  const payload = {
    id,
    senderUid,
    senderName,
    senderRole: 'admin' as const,
    recipientUid,
    recipientRole: 'passenger' as const,
    body,
    tag,
    read: false,
    readAt: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, COLLECTION_NAME, id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${COLLECTION_NAME}/${id}`);
  }

  const nowIso = new Date().toISOString();
  return {
    id,
    senderUid,
    senderName,
    senderRole: 'admin',
    recipientUid,
    recipientRole: 'passenger',
    body,
    tag,
    read: false,
    readAt: '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Subscribes strictly to the authenticated passenger's own admin notes.
 * Drivers, moderators, and other users receive [] immediately with zero reads.
 */
export function subscribeMyAdminNotes(
  user: UserProfile | null,
  onData: (notes: AdminPassengerNote[]) => void
): () => void {
  if (!user || user.role !== 'passenger' || !user.uid) {
    onData([]);
    return () => {};
  }

  const cached = sortNotesDesc(
    readCachedNotes(user.uid).filter((n) => n.recipientUid === user.uid)
  );
  onData(cached);

  const handleLocal = () => {
    const fresh = sortNotesDesc(
      readCachedNotes(user.uid).filter((n) => n.recipientUid === user.uid)
    );
    onData(fresh);
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(ADMIN_NOTES_CHANGED_EVENT, handleLocal);
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener(ADMIN_NOTES_CHANGED_EVENT, handleLocal);
      }
    };
  }
  if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener(ADMIN_NOTES_CHANGED_EVENT, handleLocal);
      }
    };
  }

  const activeUid = auth.currentUser.uid;
  const q = query(
    collection(db, COLLECTION_NAME),
    where('recipientUid', '==', activeUid),
    limit(50)
  );

  const unsubscribe = onSnapshot(
    q,
    (snap) => {
      const items = sortNotesDesc(
        snap.docs
          .map((d) => normalizeDoc(d.data() as Record<string, unknown>, d.id))
          .filter((n) => n.recipientUid === activeUid)
      );
      writeCachedNotes(activeUid, items);
      onData(items);
    },
    (error) => {
      console.warn('[admin-notes] listener error:', {
        path: COLLECTION_NAME,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  );

  return () => {
    unsubscribe();
    if (typeof window !== 'undefined') {
      window.removeEventListener(ADMIN_NOTES_CHANGED_EVENT, handleLocal);
    }
  };
}

export async function markAdminNoteRead(
  user: UserProfile,
  note: AdminPassengerNote
): Promise<void> {
  if (note.read || user.role !== 'passenger' || note.recipientUid !== user.uid) return;
  const readAt = new Date().toISOString();

  const updatedLocal = readCachedNotes(user.uid).map((n) =>
    n.id === note.id ? { ...n, read: true, readAt, updatedAt: readAt } : n
  );
  writeCachedNotes(user.uid, updatedLocal);
  notifyChanged();

  if (!navigator.onLine || !auth.currentUser || auth.currentUser.uid !== user.uid) return;
  try {
    await updateDoc(doc(db, COLLECTION_NAME, note.id), {
      read: true,
      readAt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn('[admin-notes] failed marking note read:', {
      id: note.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function dismissAdminNote(
  user: UserProfile,
  note: AdminPassengerNote
): Promise<void> {
  if (user.role !== 'passenger' || note.recipientUid !== user.uid) return;

  const nextLocal = readCachedNotes(user.uid).filter((n) => n.id !== note.id);
  writeCachedNotes(user.uid, nextLocal);
  notifyChanged();

  if (!navigator.onLine || !auth.currentUser || auth.currentUser.uid !== user.uid) return;
  try {
    await deleteDoc(doc(db, COLLECTION_NAME, note.id));
  } catch (error) {
    console.warn('[admin-notes] failed dismissing note:', {
      id: note.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Lightweight hook keeping header & notifications unread counters synced
 * without modifying any existing notification subscriptions or IndexedDB queues.
 */
export function useUnreadAdminNotesCount(user: UserProfile | null): number {
  const [count, setCount] = useState(0);
  const uid = user?.uid ?? '';
  const role = user?.role ?? '';

  useEffect(() => {
    if (!user || role !== 'passenger' || !uid) {
      setCount(0);
      return;
    }
    const unsub = subscribeMyAdminNotes(user, (notes) => {
      setCount(notes.filter((n) => !n.read).length);
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, role]);

  return count;
}
