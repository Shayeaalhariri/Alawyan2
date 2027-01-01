import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, MapPin, RefreshCw } from 'lucide-react';

interface MusafirErrorBoundaryProps {
  children: ReactNode;
  onSwitchToLocal: () => void;
  onRetry?: () => void;
}

interface MusafirErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * Protects the React.lazy Musafir screen against chunk-load failures on weak/offline
 * networks and isolates any unexpected runtime error from local Aden trips.
 */
export class MusafirErrorBoundary extends Component<
  MusafirErrorBoundaryProps,
  MusafirErrorBoundaryState
> {
  state: MusafirErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): MusafirErrorBoundaryState {
    const raw = error?.message ?? '';
    const isChunkFailure =
      /chunk|loading css|dynamically imported module|failed to fetch/i.test(raw);
    return {
      hasError: true,
      errorMessage: isChunkFailure
        ? 'تعذّر تحميل ملفات شاشة «مسافر» بسبب ضعف أو انقطاع الشبكة مؤقتاً.'
        : 'حدث خطأ غير متوقع داخل شاشة «مسافر». مشاوير عدن الداخلية لم تتأثر.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[MusafirErrorBoundary]', error, info.componentStack);
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
    this.props.onRetry?.();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <section
        dir="rtl"
        role="alert"
        className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-6 sm:p-8 text-center space-y-4"
      >
        <div className="mx-auto h-12 w-12 rounded-xl bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200 flex items-center justify-center">
          <AlertTriangle className="w-6 h-6" />
        </div>

        <div className="space-y-1 max-w-md mx-auto">
          <h2 className="font-display text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
            تعذّر فتح خدمة «مسافر» حالياً
          </h2>
          <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            {this.state.errorMessage}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={this.handleRetry}
            className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-sm font-bold flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>إعادة المحاولة</span>
          </button>

          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, errorMessage: '' });
              this.props.onSwitchToLocal();
            }}
            className="min-h-[44px] px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-sm font-bold flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <MapPin className="w-4 h-4" />
            <span>العودة إلى مشاوير داخلية</span>
          </button>
        </div>
      </section>
    );
  }
}
