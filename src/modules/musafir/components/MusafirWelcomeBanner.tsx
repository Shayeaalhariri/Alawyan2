import { ArrowLeft, Compass, X } from 'lucide-react';

interface MusafirWelcomeBannerProps {
  onTryMusafir: () => void;
  onDismiss: () => void;
}

export function MusafirWelcomeBanner({
  onTryMusafir,
  onDismiss,
}: MusafirWelcomeBannerProps) {
  return (
    <div
      dir="rtl"
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-teal-200/80 dark:border-teal-900/70 bg-teal-50/70 dark:bg-teal-950/30 px-4 py-3"
    >
      <div className="flex items-start sm:items-center gap-3 min-w-0">
        <div className="h-9 w-9 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
          <Compass className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
            جديد: خدمة «مسافر» للسفر بين المحافظات
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
            احجز مقاعد مع مكاتب السفريات أو باصات شخصية أو مركبات خاصة إلى المكلا وسيئون وتعز وصنعاء وعتق، مع دعم الطرود وكشوف أوفلاين.
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
        <button
          type="button"
          onClick={onTryMusafir}
          className="min-h-[40px] px-3.5 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
        >
          <span>جرّب مسافر</span>
          <ArrowLeft className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="إغلاق رسالة الترحيب بخدمة مسافر"
          className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
