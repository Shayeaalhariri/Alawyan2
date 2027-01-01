import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  Lock,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  authorizeAndLogDocumentView,
  getTempDocumentBlob,
  type MusafirActor,
} from '../storage/musafirDb';
import {
  TRAVEL_DOCUMENT_LABELS,
  TRAVEL_DOCUMENT_STATUS_LABELS,
  type MusafirBooking,
  type MusafirTravelDocumentMeta,
  type MusafirTrip,
  type TravelDocumentType,
} from '../types/musafir';
import {
  canActorViewTravelDocument,
  fetchSignedPrivateDocumentUrl,
  isInternationalMusafirTrip,
  isSafeDocumentPreviewUrl,
} from '../utils/musafirDocuments';

interface MusafirDocumentStatusAndPreviewProps {
  booking: MusafirBooking;
  trip?: MusafirTrip;
  actor: MusafirActor;
  onNotify: (msg: string) => void;
  onAuditUpdated?: () => Promise<void> | void;
}

interface ActivePreviewState {
  doc: MusafirTravelDocumentMeta;
  url: string | null;
  isTempBlob: boolean;
  sourceLabel: string;
  loading: boolean;
  error: string | null;
}

export function MusafirDocumentStatusAndPreview({
  booking,
  trip,
  actor,
  onNotify,
  onAuditUpdated,
}: MusafirDocumentStatusAndPreviewProps) {
  const [preview, setPreview] = useState<ActivePreviewState | null>(null);

  // Always revoke temporary objectURLs when preview closes or unmounts.
  useEffect(() => {
    const activeUrl = preview?.isTempBlob ? preview.url : null;
    return () => {
      if (activeUrl) {
        try {
          URL.revokeObjectURL(activeUrl);
        } catch {
          // Ignore revoke failure
        }
      }
    };
  }, [preview?.url, preview?.isTempBlob]);

  // Parcels do not carry passenger ID/passport documents
  if (booking.kind === 'parcel') return null;

  const isInternational = trip ? isInternationalMusafirTrip(trip) : false;
  const primaryDocType: TravelDocumentType = isInternational ? 'passport' : 'id_card';
  const idDoc = booking.documents?.id_card;
  const passportDoc = booking.documents?.passport;

  // Determine which documents to show badges for
  const docTypesToDisplay: TravelDocumentType[] = isInternational
    ? idDoc
      ? ['passport', 'id_card']
      : ['passport']
    : passportDoc
      ? ['id_card', 'passport']
      : ['id_card'];

  const handleOpenSecurePreview = async (type: TravelDocumentType) => {
    const authRes = await authorizeAndLogDocumentView(booking.id, type, actor);
    await onAuditUpdated?.();

    if (!authRes.ok) {
      onNotify(authRes.message);
      return;
    }

    const doc = authRes.doc;
    setPreview({
      doc,
      url: null,
      isTempBlob: false,
      sourceLabel: '',
      loading: true,
      error: null,
    });

    try {
      // If queued locally in Outbox before cloud upload completed, show temp Blob copy safely
      if (doc.status === 'pending_upload' || doc.storageProvider === 'local_outbox') {
        const temp = await getTempDocumentBlob(doc.fileKey);
        if (temp?.blob) {
          const blobUrl = URL.createObjectURL(temp.blob);
          setPreview({
            doc,
            url: blobUrl,
            isTempBlob: true,
            sourceLabel: 'نسخة محلية مؤقتة في طابور Outbox (تُحذف تلقائياً فور نجاح الرفع)',
            loading: false,
            error: null,
          });
          return;
        }
      }

      const signedUrl = await fetchSignedPrivateDocumentUrl({
        doc,
        actor,
      });
      if (!isSafeDocumentPreviewUrl(signedUrl)) {
        throw new Error('رابط المعاينة المُعاد غير آمن.');
      }
      setPreview({
        doc,
        url: signedUrl,
        isTempBlob: false,
        sourceLabel: `رابط موقّت من التخزين الخاص (${(doc.storageProvider ?? 'b2').toUpperCase()})`,
        loading: false,
        error: null,
      });
    } catch (err) {
      setPreview({
        doc,
        url: null,
        isTempBlob: false,
        sourceLabel: '',
        loading: false,
        error: err instanceof Error ? err.message : 'تعذّر تحميل الوثيقة للمعاينة.',
      });
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      {docTypesToDisplay.map((type) => {
        const doc = booking.documents?.[type];
        const isRequired = type === primaryDocType && isInternational;
        const canView = Boolean(doc && canActorViewTravelDocument(doc, actor));

        if (!doc) {
          return (
            <span
              key={type}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                isRequired
                  ? 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300'
                  : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
              }`}
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>
                {type === 'passport' ? 'الجواز: ناقص' : 'البطاقة: ناقصة'}
                {isRequired ? ' (إلزامي)' : ''}
              </span>
            </span>
          );
        }

        const isUploaded = doc.status === 'uploaded';
        const isPending = doc.status === 'pending_upload' || doc.status === 'uploading';

        return (
          <div
            key={type}
            className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 px-2 py-1"
          >
            <span
              className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                isUploaded
                  ? 'text-emerald-800 dark:text-emerald-300'
                  : isPending
                    ? 'text-amber-800 dark:text-amber-300'
                    : 'text-rose-700 dark:text-rose-300'
              }`}
            >
              {isUploaded ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : isPending ? (
                <Clock className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {type === 'passport' ? 'الجواز' : 'البطاقة'}:{' '}
                {TRAVEL_DOCUMENT_STATUS_LABELS[doc.status]}
              </span>
            </span>

            {canView ? (
              <button
                type="button"
                onClick={() => {
                  void handleOpenSecurePreview(type);
                }}
                className="min-h-[30px] px-2.5 rounded-md bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Eye className="w-3 h-3" />
                <span>معاينة آمنة</span>
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                <Lock className="w-3 h-3" />
                <span>محصورة بالمالك</span>
              </span>
            )}
          </div>
        );
      })}

      {/* Secure Document Preview Modal */}
      {preview && (
        <div
          dir="rtl"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label={`معاينة آمنة — ${TRAVEL_DOCUMENT_LABELS[preview.doc.type]}`}
        >
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0" />
                <div className="min-w-0">
                  <h4 className="font-display text-sm font-extrabold text-slate-900 dark:text-white truncate">
                    {TRAVEL_DOCUMENT_LABELS[preview.doc.type]} — {booking.referenceCode}
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-tabular truncate" dir="ltr">
                    {preview.doc.fileKey}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreview(null)}
                aria-label="إغلاق المعاينة الآمنة"
                className="min-h-[38px] min-w-[38px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              {preview.loading ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-slate-600 dark:text-slate-400">
                  <Loader2 className="w-6 h-6 animate-spin text-teal-700 dark:text-teal-400" />
                  <span>جارٍ التحقق من الصلاحية وجلب الوثيقة...</span>
                </div>
              ) : preview.error ? (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 text-xs text-rose-800 dark:text-rose-200 space-y-1">
                  <p className="font-bold">تعذّر عرض الوثيقة</p>
                  <p>{preview.error}</p>
                </div>
              ) : preview.url ? (
                <div className="space-y-2.5">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 overflow-hidden flex items-center justify-center max-h-[60vh]">
                    <img
                      src={preview.url}
                      alt={TRAVEL_DOCUMENT_LABELS[preview.doc.type]}
                      className="max-h-[60vh] w-auto object-contain select-none"
                    />
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
                    <span>{preview.sourceLabel}</span>
                    <span className="font-mono-tabular">
                      {preview.doc.mimeType === 'image/webp' ? 'WebP' : 'JPEG'}
                      {preview.doc.sizeBytes ? ` · ${Math.max(1, Math.round(preview.doc.sizeBytes / 1024))} ك.ب` : ''}
                    </span>
                  </p>
                </div>
              ) : null}

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                <span>تم تسجيل هذه المعاينة في سجل التدقيق (musafirAuditLogs).</span>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="min-h-[38px] px-4 rounded-xl bg-slate-900 dark:bg-teal-600 text-white text-xs font-bold cursor-pointer"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
