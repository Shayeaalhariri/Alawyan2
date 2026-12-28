import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { writeAuditLog } from '../../services/userService';
import type { UserProfile } from '../../types';
import {
  getCachedVerificationRequest,
  saveCachedVerificationRequest,
} from './localCache';
import { sanitizeNationalIdInput, validateOptionalNationalId } from './nationalIdUtils';
import {
  NATIONAL_ID_LIMITS,
  NATIONAL_ID_REGISTRY_COLLECTION,
  VERIFICATION_REQUESTS_COLLECTION,
  type UserVerificationRequest,
  type VerificationRequestStatus,
} from './types';

export const DUPLICATE_NATIONAL_ID_MSG_AR =
  'رقم البطاقة الشخصية هذا مسجّل بالفعل لحساب آخر داخل المنصة. يمكنك تركه فارغاً أو التأكد من الرقم المدخل.';

function mapDocToRequest(data: Record<string, unknown>, fallbackUid: string): UserVerificationRequest {
  const statusRaw = data.status;
  const status: VerificationRequestStatus =
    statusRaw === 'approved' || statusRaw === 'rejected' || statusRaw === 'pending'
      ? statusRaw
      : 'pending';

  return {
    uid: typeof data.uid === 'string' && data.uid ? data.uid : fallbackUid,
    fullName: typeof data.fullName === 'string' ? data.fullName : '',
    phone: typeof data.phone === 'string' ? data.phone : '',
    nationalId: typeof data.nationalId === 'string' ? data.nationalId : '',
    authProvider: data.authProvider === 'phone' ? 'phone' : 'google',
    status,
    rejectionReason: typeof data.rejectionReason === 'string' ? data.rejectionReason : '',
    submittedAtIso:
      typeof data.submittedAtIso === 'string' && data.submittedAtIso
        ? data.submittedAtIso
        : new Date().toISOString(),
    reviewedBy: typeof data.reviewedBy === 'string' ? data.reviewedBy : '',
    submittedAt: data.submittedAt,
    reviewedAt: data.reviewedAt,
    updatedAt: data.updatedAt,
  };
}

function isDuplicateError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  const code =
    typeof (error as { code?: unknown } | null)?.code === 'string'
      ? String((error as { code?: string }).code).toLowerCase()
      : '';
  return (
    code.includes('already-exists') ||
    msg.includes('already-exists') ||
    msg.includes(DUPLICATE_NATIONAL_ID_MSG_AR.toLowerCase())
  );
}

/**
 * Checks whether an optional sanitized National ID is already registered.
 * Never throws on empty input or offline state.
 */
export async function checkNationalIdAvailability(
  rawNationalId: string,
  currentUid?: string
): Promise<{
  available: boolean;
  sanitized: string;
  reason?: string;
}> {
  const sanitized = sanitizeNationalIdInput(rawNationalId);
  if (!sanitized) {
    return { available: true, sanitized: '' };
  }

  const validationErr = validateOptionalNationalId(sanitized);
  if (validationErr) {
    return { available: false, sanitized, reason: validationErr };
  }

  if (typeof navigator === 'undefined' || !navigator.onLine || !auth.currentUser) {
    return { available: true, sanitized };
  }

  try {
    const snap = await getDoc(doc(db, NATIONAL_ID_REGISTRY_COLLECTION, sanitized));
    if (snap.exists()) {
      const ownerUid = String((snap.data() as { ownerUid?: unknown }).ownerUid ?? '');
      if (currentUid && ownerUid === currentUid) {
        return { available: true, sanitized };
      }
      return { available: false, sanitized, reason: DUPLICATE_NATIONAL_ID_MSG_AR };
    }
    return { available: true, sanitized };
  } catch {
    // Allow transaction check to enforce authoritative uniqueness
    return { available: true, sanitized };
  }
}

/**
 * Creates a `pending` manual verification request for a newly registered user
 * and reserves their optional sanitized National ID atomically in `national_id_registry`.
 * Super Admins are auto-skipped so admin access can never be locked out.
 */
export async function createPendingVerificationRequest(
  profile: UserProfile,
  rawNationalId: string
): Promise<UserVerificationRequest | null> {
  if (profile.role === 'super_admin') {
    return null;
  }

  const sanitizedNationalId = sanitizeNationalIdInput(rawNationalId);
  const validationErr = validateOptionalNationalId(sanitizedNationalId);
  if (validationErr) {
    throw new Error(validationErr);
  }

  const nowIso = new Date().toISOString();
  const baseRecord: UserVerificationRequest = {
    uid: profile.uid,
    fullName: profile.fullName,
    phone: profile.phone,
    nationalId: sanitizedNationalId,
    authProvider: profile.authProvider,
    status: 'pending',
    rejectionReason: '',
    submittedAtIso: nowIso,
    reviewedBy: '',
  };

  if (typeof navigator === 'undefined' || !navigator.onLine || !auth.currentUser) {
    await saveCachedVerificationRequest(baseRecord);
    return baseRecord;
  }

  const reqRef = doc(db, VERIFICATION_REQUESTS_COLLECTION, profile.uid);
  const regRef = sanitizedNationalId
    ? doc(db, NATIONAL_ID_REGISTRY_COLLECTION, sanitizedNationalId)
    : null;

  try {
    const committed = await runTransaction(db, async (tx) => {
      const existingReqSnap = await tx.get(reqRef);
      if (existingReqSnap.exists()) {
        return mapDocToRequest(existingReqSnap.data() as Record<string, unknown>, profile.uid);
      }

      if (regRef) {
        const regSnap = await tx.get(regRef);
        if (regSnap.exists()) {
          const ownerUid = String((regSnap.data() as { ownerUid?: unknown }).ownerUid ?? '');
          if (ownerUid && ownerUid !== profile.uid) {
            throw new Error(DUPLICATE_NATIONAL_ID_MSG_AR);
          }
        }
        tx.set(regRef, {
          nationalIdKey: sanitizedNationalId,
          ownerUid: profile.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(reqRef, {
        uid: baseRecord.uid,
        fullName: baseRecord.fullName,
        phone: baseRecord.phone,
        nationalId: baseRecord.nationalId,
        authProvider: baseRecord.authProvider,
        status: 'pending',
        rejectionReason: '',
        submittedAtIso: baseRecord.submittedAtIso,
        reviewedBy: '',
        submittedAt: serverTimestamp(),
        reviewedAt: null,
        updatedAt: serverTimestamp(),
      });

      return baseRecord;
    });

    await saveCachedVerificationRequest(committed);
    return committed;
  } catch (err) {
    if (isDuplicateError(err)) {
      throw new Error(DUPLICATE_NATIONAL_ID_MSG_AR);
    }
    handleFirestoreError(err, OperationType.WRITE, `${VERIFICATION_REQUESTS_COLLECTION}/${profile.uid}`);
  }
}

export async function fetchMyVerificationRequest(
  uid: string
): Promise<UserVerificationRequest | null> {
  if (!uid) return null;
  const cached = await getCachedVerificationRequest(uid);

  if (typeof navigator === 'undefined' || !navigator.onLine || !auth.currentUser) {
    return cached;
  }

  try {
    const snap = await getDoc(doc(db, VERIFICATION_REQUESTS_COLLECTION, uid));
    if (!snap.exists()) {
      return cached;
    }
    const mapped = mapDocToRequest(snap.data() as Record<string, unknown>, uid);
    await saveCachedVerificationRequest(mapped);
    return mapped;
  } catch {
    return cached;
  }
}

export function subscribeMyVerificationRequest(
  uid: string,
  callbacks: {
    onData: (record: UserVerificationRequest | null) => void;
    onError?: (err: unknown) => void;
  }
): () => void {
  if (!uid || !auth.currentUser) {
    return () => {};
  }

  const ref = doc(db, VERIFICATION_REQUESTS_COLLECTION, uid);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        callbacks.onData(null);
        return;
      }
      const mapped = mapDocToRequest(snap.data() as Record<string, unknown>, uid);
      void saveCachedVerificationRequest(mapped);
      callbacks.onData(mapped);
    },
    (err) => {
      callbacks.onError?.(err);
    }
  );
}

/**
 * Fetches verification requests for Admin / authorized Moderator review panel.
 */
export async function fetchVerificationRequestsForAdmin(
  statusFilter: VerificationRequestStatus | 'all' = 'all'
): Promise<UserVerificationRequest[]> {
  if (!auth.currentUser) return [];
  const path = VERIFICATION_REQUESTS_COLLECTION;
  try {
    const colRef = collection(db, path);
    const q =
      statusFilter === 'all'
        ? query(colRef, limit(150))
        : query(colRef, where('status', '==', statusFilter), limit(150));

    const snap = await getDocs(q);
    const list = snap.docs.map((d) =>
      mapDocToRequest(d.data() as Record<string, unknown>, d.id)
    );
    list.sort((a, b) => Date.parse(b.submittedAtIso || '') - Date.parse(a.submittedAtIso || ''));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function approveVerificationRequest(
  adminUser: UserProfile,
  target: UserVerificationRequest
): Promise<void> {
  const path = `${VERIFICATION_REQUESTS_COLLECTION}/${target.uid}`;
  try {
    await updateDoc(doc(db, VERIFICATION_REQUESTS_COLLECTION, target.uid), {
      status: 'approved',
      rejectionReason: '',
      reviewedBy: adminUser.uid,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void writeAuditLog({
      actorUid: adminUser.uid,
      actorName: adminUser.fullName,
      actorRole: adminUser.role,
      actionType: 'approve_registration',
      targetType: 'user_verification_request',
      targetId: target.uid,
      previousValue: target.status,
      newValue: 'approved',
    }).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function rejectVerificationRequest(
  adminUser: UserProfile,
  target: UserVerificationRequest,
  rawReason: string
): Promise<void> {
  const cleanReason = rawReason.trim().slice(0, NATIONAL_ID_LIMITS.REJECTION_REASON_MAX);
  const path = `${VERIFICATION_REQUESTS_COLLECTION}/${target.uid}`;
  try {
    await updateDoc(doc(db, VERIFICATION_REQUESTS_COLLECTION, target.uid), {
      status: 'rejected',
      rejectionReason: cleanReason,
      reviewedBy: adminUser.uid,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void writeAuditLog({
      actorUid: adminUser.uid,
      actorName: adminUser.fullName,
      actorRole: adminUser.role,
      actionType: 'reject_registration',
      targetType: 'user_verification_request',
      targetId: target.uid,
      previousValue: target.status,
      newValue: cleanReason ? `rejected: ${cleanReason}` : 'rejected',
    }).catch(() => {});
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export interface DeleteVerificationRequestOptions {
  releaseNationalId?: boolean;
  deleteUserProfile?: boolean;
}

/**
 * Super-Admin-only atomic deletion of a new registration verification request.
 * Optionally releases `national_id_registry/{nationalId}` (only when owned by `target.uid`)
 * and removes `users/{uid}` + `phone_registry/{phone}` (only when owned by `target.uid`).
 * Never allows deleting a `super_admin` account or the acting admin's own record.
 */
export async function deleteVerificationRequest(
  adminUser: UserProfile,
  target: UserVerificationRequest,
  options: DeleteVerificationRequestOptions = {}
): Promise<{
  deletedRequest: boolean;
  releasedNationalId: boolean;
  deletedProfile: boolean;
  releasedPhone: boolean;
}> {
  if (adminUser.role !== 'super_admin') {
    throw new Error('صلاحية حذف طلبات التسجيل محصورة بمدير النظام (Super Admin) فقط.');
  }
  if (!target.uid || target.uid === adminUser.uid) {
    throw new Error('لا يمكن حذف حساب مدير النظام الحالي.');
  }

  const releaseNationalId = options.releaseNationalId !== false;
  const deleteUserProfile = options.deleteUserProfile !== false;

  const cleanNationalId = sanitizeNationalIdInput(target.nationalId);
  const phoneKey = sanitizeNationalIdInput(target.phone);

  const reqRef = doc(db, VERIFICATION_REQUESTS_COLLECTION, target.uid);
  const natRef =
    releaseNationalId && cleanNationalId
      ? doc(db, NATIONAL_ID_REGISTRY_COLLECTION, cleanNationalId)
      : null;
  const userRef = deleteUserProfile ? doc(db, 'users', target.uid) : null;
  const phoneRef =
    deleteUserProfile && /^[0-9]{7,15}$/.test(phoneKey)
      ? doc(db, 'phone_registry', phoneKey)
      : null;

  const path = `${VERIFICATION_REQUESTS_COLLECTION}/${target.uid}`;

  try {
    const result = await runTransaction(db, async (tx) => {
      // Read phase first (Firestore transaction requirement)
      const [reqSnap, natSnap, userSnap, phoneSnap] = await Promise.all([
        tx.get(reqRef),
        natRef ? tx.get(natRef) : Promise.resolve(null),
        userRef ? tx.get(userRef) : Promise.resolve(null),
        phoneRef ? tx.get(phoneRef) : Promise.resolve(null),
      ]);

      if (userSnap?.exists()) {
        const role = String((userSnap.data() as { role?: unknown }).role ?? '');
        if (role === 'super_admin') {
          throw new Error('لا يمكن حذف حساب يمتلك صلاحية مدير النظام (Super Admin).');
        }
      }

      let deletedRequest = false;
      let releasedNat = false;
      let deletedProf = false;
      let releasedPh = false;

      if (reqSnap.exists()) {
        tx.delete(reqRef);
        deletedRequest = true;
      }

      if (
        natRef &&
        natSnap?.exists() &&
        String((natSnap.data() as { ownerUid?: unknown }).ownerUid ?? '') === target.uid
      ) {
        tx.delete(natRef);
        releasedNat = true;
      }

      if (
        phoneRef &&
        phoneSnap?.exists() &&
        String((phoneSnap.data() as { ownerUid?: unknown }).ownerUid ?? '') === target.uid
      ) {
        tx.delete(phoneRef);
        releasedPh = true;
      }

      if (userRef && userSnap?.exists()) {
        tx.delete(userRef);
        deletedProf = true;
      }

      return {
        deletedRequest,
        releasedNationalId: releasedNat,
        deletedProfile: deletedProf,
        releasedPhone: releasedPh,
      };
    });

    void writeAuditLog({
      actorUid: adminUser.uid,
      actorName: adminUser.fullName,
      actorRole: adminUser.role,
      actionType: 'delete_verification_request',
      targetType: 'user_verification_request',
      targetId: target.uid,
      previousValue: `${target.fullName} | ${target.phone} | ${target.status}`,
      newValue: JSON.stringify(result),
    }).catch(() => {});

    return result;
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('لا يمكن حذف حساب') || err.message.includes('صلاحية حذف'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function triggerBrowserDecisionNotification(
  status: 'approved' | 'rejected',
  rejectionReason?: string
): void {
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const title =
      status === 'approved'
        ? 'تم قبول حسابك في «على وين»'
        : 'تم رفض طلب تسجيل حسابك في «على وين»';
    const body =
      status === 'approved'
        ? 'تم تأكيد معلوماتك بنجاح، يمكنك الآن استخدام التطبيق.'
        : rejectionReason?.trim()
          ? `السبب: ${rejectionReason.trim()}`
          : 'يرجى التواصل عبر واتساب أو مراجعة البيانات المسجلة.';

    new Notification(title, {
      body,
      icon: '/pwa-192x192.png',
      lang: 'ar',
      dir: 'rtl',
    });
  } catch {
    // Notification constructors can throw on certain Android WebViews
  }
}

/**
 * Lightweight gate hook used in App.tsx.
 * Existing users with NO `user_verification_requests/{uid}` document are NOT gated.
 * Super Admins are never gated.
 */
export function useManualVerificationGate(
  profile: UserProfile | null,
  isOnline: boolean
): {
  verificationRequest: UserVerificationRequest | null;
  loadingVerification: boolean;
  isBlockedByVerification: boolean;
  refreshVerification: () => Promise<void>;
} {
  const uid = profile?.uid ?? '';
  const isSuperAdmin = profile?.role === 'super_admin';
  const [verificationRequest, setVerificationRequest] = useState<UserVerificationRequest | null>(
    null
  );
  const [loadingVerification, setLoadingVerification] = useState(false);
  const prevStatusRef = useRef<VerificationRequestStatus | null>(null);

  const handleIncomingRecord = useCallback((next: UserVerificationRequest | null) => {
    const prev = prevStatusRef.current;
    if (
      next &&
      prev === 'pending' &&
      (next.status === 'approved' || next.status === 'rejected')
    ) {
      triggerBrowserDecisionNotification(next.status, next.rejectionReason);
    }
    prevStatusRef.current = next?.status ?? null;
    setVerificationRequest(next);
  }, []);

  const refreshVerification = useCallback(async () => {
    if (!uid || isSuperAdmin) return;
    setLoadingVerification(true);
    try {
      const latest = await fetchMyVerificationRequest(uid);
      handleIncomingRecord(latest);
    } finally {
      setLoadingVerification(false);
    }
  }, [uid, isSuperAdmin, handleIncomingRecord]);

  useEffect(() => {
    if (!uid || isSuperAdmin) {
      prevStatusRef.current = null;
      setVerificationRequest(null);
      setLoadingVerification(false);
      return;
    }

    let cancelled = false;
    setLoadingVerification(true);

    void getCachedVerificationRequest(uid).then((cached) => {
      if (cancelled) return;
      if (cached) {
        handleIncomingRecord(cached);
      }
      if (!isOnline || !auth.currentUser) {
        setLoadingVerification(false);
      }
    });

    if (!isOnline || !auth.currentUser) {
      return () => {
        cancelled = true;
      };
    }

    const unsubscribe = subscribeMyVerificationRequest(uid, {
      onData: (record) => {
        if (cancelled) return;
        handleIncomingRecord(record);
        setLoadingVerification(false);
      },
      onError: () => {
        if (cancelled) return;
        setLoadingVerification(false);
      },
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [uid, isSuperAdmin, isOnline, handleIncomingRecord]);

  const isBlockedByVerification = Boolean(
    profile &&
      !isSuperAdmin &&
      verificationRequest &&
      (verificationRequest.status === 'pending' || verificationRequest.status === 'rejected')
  );

  return {
    verificationRequest,
    loadingVerification,
    isBlockedByVerification,
    refreshVerification,
  };
}
