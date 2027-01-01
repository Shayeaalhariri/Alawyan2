import type {
  MusafirTravelDocumentMeta,
  MusafirTrip,
  TravelDocumentMimeType,
  TravelDocumentType,
} from '../types/musafir';

export const MUSAFIR_DOC_MAX_WIDTH = 1280;
export const MUSAFIR_DOC_QUALITY = 0.7;
export const MUSAFIR_DOC_MAX_RAW_BYTES = 20 * 1024 * 1024;
export const MUSAFIR_DOC_MAX_COMPRESSED_BYTES = 2.1 * 1024 * 1024;

const ALLOWED_INPUT_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

// Matches server.ts VALID_R2_KEY_RE for private kyc/{ownerId}/{filename}.{ext} storage paths.
const VALID_DOC_KEY_RE =
  /^kyc\/[a-zA-Z0-9_\-]{1,128}\/[a-zA-Z0-9_\-]{1,80}\.(jpg|jpeg|webp)$/;

export interface CompressedTravelDocument {
  blob: Blob;
  mimeType: TravelDocumentMimeType;
  sizeBytes: number;
  width: number;
  height: number;
  usedFallbackJpeg: boolean;
}

export interface DocumentUploadAdapterResult {
  key: string;
  mimeType: TravelDocumentMimeType;
  sizeBytes: number;
  storageProvider: 'b2' | 'r2';
}

export interface DocumentAccessActor {
  uid: string;
  label: string;
  isAdmin?: boolean;
}

export function isInternationalMusafirTrip(
  trip: Pick<MusafirTrip, 'tripScope' | 'notes'>,
): boolean {
  if (trip.tripScope === 'international') return true;
  if (trip.tripScope === 'domestic') return false;
  return Boolean(trip.notes && /دول[يية]|خارج[يية]|عبور حدود|السعودية|عمان|جواز/.test(trip.notes));
}

export function sanitizeKeySegment(raw: string, maxLen: number): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_\-]/g, '_').replace(/_+/g, '_');
  const trimmed = cleaned.replace(/^_+|_+$/g, '');
  if (!trimmed) return 'item';
  return trimmed.slice(0, maxLen);
}

export function isValidMusafirDocumentKey(value: unknown): value is string {
  return typeof value === 'string' && VALID_DOC_KEY_RE.test(value.trim());
}

/**
 * Generates a path-traversal-safe private storage key scoped to ownerUid:
 * kyc/{ownerUid}/{bookingId}_{docType}_{rand}.{webp|jpg}
 */
export function buildTravelDocumentFileKey(params: {
  ownerUid: string;
  bookingId: string;
  type: TravelDocumentType;
  mimeType: TravelDocumentMimeType;
}): string {
  const safeOwner = sanitizeKeySegment(params.ownerUid, 120);
  const safeBooking = sanitizeKeySegment(params.bookingId, 48);
  const suffix = Math.random().toString(36).slice(2, 10);
  const ext = params.mimeType === 'image/webp' ? 'webp' : 'jpg';
  const filePart = `${safeBooking}_${params.type}_${suffix}`.slice(0, 80);
  return `kyc/${safeOwner}/${filePart}.${ext}`;
}

export function canActorViewTravelDocument(
  doc: Pick<MusafirTravelDocumentMeta, 'providerOwnerUid'>,
  actor: Pick<DocumentAccessActor, 'uid' | 'isAdmin'>,
): boolean {
  if (actor.isAdmin) return true;
  if (!actor.uid || !doc.providerOwnerUid) return false;
  return actor.uid === doc.providerOwnerUid;
}

export function isSafeDocumentPreviewUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('blob:')) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function computeScaledDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxWidth = MUSAFIR_DOC_MAX_WIDTH,
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(naturalWidth || 1));
  const safeH = Math.max(1, Math.round(naturalHeight || 1));
  if (safeW <= maxWidth) {
    return { width: safeW, height: safeH };
  }
  const ratio = maxWidth / safeW;
  return {
    width: maxWidth,
    height: Math.max(1, Math.round(safeH * ratio)),
  };
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Compresses an ID card / passport photo strictly in the browser via Canvas:
 * - Maximum width: 1280px (aspect ratio preserved, never upscaled)
 * - Quality: 0.7
 * - Primary format: WebP, automatic fallback to JPEG if WebP encoding isn't supported
 * Never returns base64 strings — returns a binary Blob ready for private upload or temporary Outbox storage.
 */
export async function compressTravelDocumentImage(
  file: File | Blob,
): Promise<CompressedTravelDocument> {
  if (!file || file.size === 0) {
    throw new Error('ملف الصورة فارغ. يرجى اختيار صورة صالحة.');
  }
  if (file.size > MUSAFIR_DOC_MAX_RAW_BYTES) {
    throw new Error('حجم الصورة كبير جداً. يرجى اختيار صورة أقل من 20 ميجابايت.');
  }
  const rawMime = (file.type || '').trim().toLowerCase();
  if (rawMime && !ALLOWED_INPUT_MIMES.has(rawMime)) {
    throw new Error('صيغة الملف غير مدعومة. المسموح: JPEG أو PNG أو WebP فقط.');
  }
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    throw new Error('ضغط الصور متاح داخل المتصفح فقط.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('تعذّر قراءة الصورة. اختر صورة بطاقة أو جواز بصيغة JPEG أو PNG أو WebP.'));
      el.src = objectUrl;
    });

    const { width, height } = computeScaledDimensions(
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      MUSAFIR_DOC_MAX_WIDTH,
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('المتصفح لا يدعم ضغط الصور عبر Canvas.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let usedFallbackJpeg = false;
    let chosenMime: TravelDocumentMimeType = 'image/webp';
    let blob = await canvasToBlob(canvas, 'image/webp', MUSAFIR_DOC_QUALITY);

    // Safari / older WebViews silently emit image/png or null when WebP encoding isn't supported.
    if (!blob || blob.size === 0 || blob.type.toLowerCase() !== 'image/webp') {
      usedFallbackJpeg = true;
      chosenMime = 'image/jpeg';
      blob = await canvasToBlob(canvas, 'image/jpeg', MUSAFIR_DOC_QUALITY);
    }

    if (!blob || blob.size === 0) {
      throw new Error('تعذّر ترميز الصورة المضغوطة. جرّب صورة أخرى.');
    }

    if (blob.size > MUSAFIR_DOC_MAX_COMPRESSED_BYTES) {
      throw new Error('حجم الصورة بعد الضغط ما زال مرتفعاً (أكبر من 2 ميجابايت). يرجى التقاط صورة أوضح وأقرب.');
    }

    const finalBlob =
      blob.type.toLowerCase() === chosenMime
        ? blob
        : new Blob([blob], { type: chosenMime });

    return {
      blob: finalBlob,
      mimeType: chosenMime,
      sizeBytes: finalBlob.size,
      width,
      height,
      usedFallbackJpeg,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function resolveActiveFirebaseIdToken(): Promise<string | null> {
  try {
    const { auth } = await import('../../../lib/firebase');
    if (auth.currentUser) {
      return await auth.currentUser.getIdToken();
    }
  } catch {
    // Continue to check isolated provider auth session
  }
  return null;
}

/**
 * Uploads a compressed binary Blob directly to the private Backblaze B2 bucket via
 * /api/media/presign-upload (with /api/media/upload server fallback).
 * Never sends base64 and never hardcodes bucket credentials on the client.
 */
export async function uploadTravelDocumentToPrivateStorage(params: {
  blob: Blob;
  mimeType: TravelDocumentMimeType;
  ownerUid: string;
  idToken?: string | null;
}): Promise<DocumentUploadAdapterResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('OFFLINE');
  }
  const safeOwnerUid = sanitizeKeySegment(params.ownerUid, 120);
  const idToken = params.idToken ?? (await resolveActiveFirebaseIdToken());
  if (!idToken) {
    throw new Error('AUTH_REQUIRED');
  }

  const presignRes = await fetch('/api/media/presign-upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      category: 'kyc',
      ownerId: safeOwnerUid,
      mimeType: params.mimeType,
      sizeBytes: params.blob.size,
      uploadContext: 'musafir_travel_doc',
    }),
  });

  if (presignRes.status === 503) {
    throw new Error('STORAGE_UNAVAILABLE');
  }

  const presignJson = (await presignRes.json().catch(() => ({}))) as {
    key?: string;
    uploadUrl?: string;
    headers?: Record<string, string>;
    storageProvider?: 'b2' | 'r2';
    error?: string;
  };

  if (presignRes.ok && presignJson.key && presignJson.uploadUrl && isValidMusafirDocumentKey(presignJson.key)) {
    const putRes = await fetch(presignJson.uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': presignJson.headers?.['Content-Type'] || params.mimeType,
      },
      body: params.blob,
    });
    if (putRes.ok) {
      return {
        key: presignJson.key,
        mimeType: params.mimeType,
        sizeBytes: params.blob.size,
        storageProvider: presignJson.storageProvider === 'r2' ? 'r2' : 'b2',
      };
    }
  }

  // Fallback to authenticated server proxy upload if direct PUT hits CORS or transient error
  const fallbackRes = await fetch('/api/media/upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': params.mimeType,
      'x-media-category': 'kyc',
      'x-media-owner-id': safeOwnerUid,
      'x-media-context': 'musafir_travel_doc',
    },
    body: params.blob,
  });

  if (fallbackRes.status === 503) {
    throw new Error('STORAGE_UNAVAILABLE');
  }

  const fallbackJson = (await fallbackRes.json().catch(() => ({}))) as {
    key?: string;
    mimeType?: string;
    sizeBytes?: number;
    error?: string;
  };

  if (!fallbackRes.ok || !fallbackJson.key || !isValidMusafirDocumentKey(fallbackJson.key)) {
    throw new Error(fallbackJson.error || `فشل رفع الوثيقة إلى التخزين الخاص (${fallbackRes.status}).`);
  }

  return {
    key: fallbackJson.key,
    mimeType:
      fallbackJson.mimeType === 'image/jpeg' ? 'image/jpeg' : params.mimeType,
    sizeBytes: Number(fallbackJson.sizeBytes) || params.blob.size,
    storageProvider: 'b2',
  };
}

/**
 * Fetches a short-lived signed view URL from the private bucket endpoint.
 * Enforces ownerUid / admin check before requesting.
 */
export async function fetchSignedPrivateDocumentUrl(params: {
  doc: MusafirTravelDocumentMeta;
  actor: DocumentAccessActor;
  idToken?: string | null;
}): Promise<string> {
  if (!canActorViewTravelDocument(params.doc, params.actor)) {
    throw new Error('غير مصرّح لك بمعاينة هذه الوثيقة.');
  }
  if (!isValidMusafirDocumentKey(params.doc.fileKey)) {
    throw new Error('مرجع الوثيقة غير صالح.');
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('معاينة الوثيقة المرفوعة سحابياً تتطلب اتصالاً بالإنترنت.');
  }

  const idToken = params.idToken ?? (await resolveActiveFirebaseIdToken());
  if (!idToken) {
    throw new Error('يتطلب عرض الوثيقة من التخزين الخاص جلسة Firebase موثّقة.');
  }

  const res = await fetch('/api/media/presign-download', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ key: params.doc.fileKey.trim(), intent: 'view' }),
  });

  const json = (await res.json().catch(() => ({}))) as {
    url?: string;
    error?: string;
  };

  if (!res.ok || !json.url || !isSafeDocumentPreviewUrl(json.url)) {
    throw new Error(json.error || `تعذّر تجهيز رابط المعاينة الآمن (${res.status}).`);
  }

  return json.url;
}
