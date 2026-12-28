import type { UserVerificationRequest } from './types';

const IDB_NAME = 'alawayn_manual_verification_v1';
const IDB_VERSION = 1;
const STORE_NAME = 'requests';
const LS_FALLBACK_PREFIX = 'alawayn_manual_verification_v1_';

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'uid' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function toSerializable(record: UserVerificationRequest): UserVerificationRequest {
  return {
    uid: record.uid,
    fullName: record.fullName,
    phone: record.phone,
    nationalId: record.nationalId,
    authProvider: record.authProvider,
    status: record.status,
    rejectionReason: record.rejectionReason,
    submittedAtIso: record.submittedAtIso,
    reviewedBy: record.reviewedBy,
  };
}

export async function saveCachedVerificationRequest(
  record: UserVerificationRequest
): Promise<void> {
  const safeRecord = toSerializable(record);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${LS_FALLBACK_PREFIX}${safeRecord.uid}`, JSON.stringify(safeRecord));
    }
  } catch {
    // ignore quota / restricted storage errors
  }

  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(safeRecord);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function getCachedVerificationRequest(
  uid: string
): Promise<UserVerificationRequest | null> {
  if (!uid) return null;

  const db = await openCacheDb();
  if (db) {
    const fromIdb = await new Promise<UserVerificationRequest | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(uid);
        req.onsuccess = () => {
          db.close();
          resolve((req.result as UserVerificationRequest | undefined) ?? null);
        };
        req.onerror = () => {
          db.close();
          resolve(null);
        };
      } catch {
        db.close();
        resolve(null);
      }
    });
    if (fromIdb) return fromIdb;
  }

  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(`${LS_FALLBACK_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserVerificationRequest;
    return parsed?.uid === uid ? parsed : null;
  } catch {
    return null;
  }
}

export async function clearCachedVerificationRequest(uid: string): Promise<void> {
  if (!uid) return;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`${LS_FALLBACK_PREFIX}${uid}`);
    }
  } catch {
    // ignore storage errors
  }

  const db = await openCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(uid);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
