import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

export interface ErrorBoundaryFallbackContext {
  errorMessage: string;
  label?: string;
  reset: () => void;
}

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  label?: string;
  fallback?: React.ReactNode | ((ctx: ErrorBoundaryFallbackContext) => React.ReactNode);
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, State> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || 'حدث خطأ غير متوقع في التطبيق.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    const tag = this.props.label ? `[ErrorBoundary:${this.props.label}]` : '[ErrorBoundary]';
    console.error(tag, error, info.componentStack);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleReload = (): void => {
    try {
      if (typeof window !== 'undefined') {
        window.location.reload();
      }
    } catch {
      this.handleReset();
    }
  };

  render() {
    if (this.state.hasError) {
      let friendlyMessage = this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage);
        if (parsed?.error) {
          friendlyMessage = String(parsed.error).includes('Missing or insufficient permissions')
            ? 'عذراً، لا تملك الصلاحية الكافية لتنفيذ هذه العملية.'
            : String(parsed.error);
        }
      } catch {
        // Plain text error
      }

      if (typeof this.props.fallback === 'function') {
        return this.props.fallback({
          errorMessage: friendlyMessage,
          label: this.props.label,
          reset: this.handleReset,
        });
      }

      if (this.props.fallback !== undefined) {
        return this.props.fallback;
      }

      return (
        <div
          dir="rtl"
          className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center shadow-sm">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              تعذّر عرض هذه الصفحة
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {friendlyMessage}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={this.handleReset}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              >
                <RotateCcw className="h-4 w-4" />
                إعادة المحاولة
              </button>
              <button
                type="button"
                onClick={this.handleReload}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-900 transition-colors"
              >
                <RefreshCw className="h-4 w-4" />
                إعادة تحميل التطبيق
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
