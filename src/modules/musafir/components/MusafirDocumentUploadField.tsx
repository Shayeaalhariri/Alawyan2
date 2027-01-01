import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
  WifiOff,
} from 'lucide-react';
import {
  TRAVEL_DOCUMENT_LABELS,
  type TravelDocumentType,
} from '../types/musafir';
import {
  compressTravelDocumentImage,
  type CompressedTravelDocument,
} from '../utils/musafirDocuments';

export interface SelectedTravelDocument extends CompressedTravelDocument {
  type: TravelDocumentType;
}

interface MusafirDocumentUploadFieldProps {
  type: TravelDocumentType;
  required: boolean;
  value: SelectedTravelDocument | null;
  onChange: (next: SelectedTravelDocument | null) => void;
  isOffline: boolean;
  disabled?: boolean;
}

function formatKb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} ك.ب`;
}

export function MusafirDocumentUploadField({
  type,
  required,
  value,
  onChange,
  isOffline,
  disabled,
}: MusafirDocumentUploadFieldProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  // Create and revoke in-memory objectURL (never stores base64 in state/storage).
  useEffect(() => {
    if (!value) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(value.blob);
    setPreviewUrl(url);
    return () => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke errors
      }
    };
  }, [value]);

  const handleFilePicked = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setCompressing(true);
    try {
      const compressed = await compressTravelDocumentImage(file);
      onChange({ ...compressed, type });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذّر ضغط الصورة المختارة.');
    } finally {
      setCompressing(false);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  };

  const label = TRAVEL_DOCUMENT_LABELS[type];
  const helper =
    type === 'passport'
      ? required
        ? 'إلزامية للرحلات الدولية — تُحفظ مؤقتاً في Outbox عند انقطاع الإنترنت.'
        : 'اختيارية للرحلات الداخلية — تُضغط تلقائياً قبل الرفع.'
      : required
        ? 'مطلوبة لإتمام هذا الحجز.'
        : 'اختيارية للرحلات الداخلية لتسريع إجراءات الكشف والنقاط.';

  return (
    <div
      className={`rounded-xl border p-3.5 space-y-2.5 transition-colors ${
        required && !value
          ? 'border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20'
          : value
            ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20'
            : 'border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-extrabold text-slate-900 dark:text-white">
            <Camera className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
            <span>{label}</span>
            {required ? (
              <span className="rounded-md bg-rose-100 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 px-1.5 py-0.5 text-[10px] font-bold text-rose-800 dark:text-rose-300">
                إلزامي
              </span>
            ) : (
              <span className="rounded-md bg-slate-200/70 dark:bg-slate-700 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-slate-300">
                اختياري
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">{helper}</p>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          disabled={disabled || compressing}
          onChange={(e) => {
            void handleFilePicked(e.target.files?.[0]);
          }}
        />
      </div>

      {isOffline && (
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>غير متصل بالإنترنت — ستُحفظ الصورة مؤقتاً في Outbox وتُرفع تلقائياً عند عودة الشبكة.</span>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-start gap-1.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-2 text-[11px] font-semibold text-rose-800 dark:text-rose-200">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {compressing ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-teal-300 dark:border-teal-800 bg-white dark:bg-slate-900 py-5 text-xs font-semibold text-teal-800 dark:text-teal-300">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>جارٍ ضغط الصورة وتجهيزها (WebP / JPEG)...</span>
        </div>
      ) : value && previewUrl ? (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-emerald-200/80 dark:border-emerald-900/70 bg-white dark:bg-slate-900 p-2.5">
          <img
            src={previewUrl}
            alt={`معاينة ${label}`}
            className="w-full sm:w-28 h-24 sm:h-20 object-cover rounded-lg border border-slate-200 dark:border-slate-700 shrink-0 bg-slate-100 dark:bg-slate-800"
          />
          <div className="flex-1 min-w-0 space-y-1 text-[11px]">
            <div className="flex items-center gap-1 font-bold text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>جاهزة للرفع الآمن</span>
            </div>
            <div className="text-slate-600 dark:text-slate-400 font-mono-tabular flex flex-wrap items-center gap-x-1.5">
              <span>{value.mimeType === 'image/webp' ? 'WebP' : 'JPEG'}</span>
              <span aria-hidden="true">·</span>
              <span>{formatKb(value.sizeBytes)}</span>
              <span aria-hidden="true">·</span>
              <span>
                {value.width}×{value.height}px
              </span>
            </div>
            {value.usedFallbackJpeg && (
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                تم استخدام JPEG تلقائياً لعدم دعم ترميز WebP على هذا الجهاز.
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={disabled}
              onClick={() => inputRef.current?.click()}
              className="min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>استبدال</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                setErrorMsg(null);
                onChange(null);
              }}
              aria-label={`إزالة ${label}`}
              className="min-h-[40px] px-3 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>إزالة</span>
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          className="w-full min-h-[44px] rounded-xl border border-dashed border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:border-teal-600 dark:hover:border-teal-500 text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <Camera className="w-4 h-4 text-teal-700 dark:text-teal-400" />
          <span>اختيار / تصوير {label}</span>
        </button>
      )}
    </div>
  );
}
