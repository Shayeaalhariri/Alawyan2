import React, { useEffect, useState } from 'react';
import { Clock, AlertTriangle } from 'lucide-react';

interface MusafirPaymentCountdownBadgeProps {
  deadlineAt?: string;
  onExpired?: () => void;
}

export function formatRemainingCountdown(deadlineAt: string, nowMs: number): {
  expired: boolean;
  label: string;
} {
  const targetMs = Date.parse(deadlineAt);
  if (!Number.isFinite(targetMs)) {
    return { expired: false, label: 'مهلة غير محددة' };
  }
  const diffSec = Math.floor((targetMs - nowMs) / 1000);
  if (diffSec <= 0) {
    return { expired: true, label: 'انتهت المهلة' };
  }
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    expired: false,
    label: hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`,
  };
}

export function MusafirPaymentCountdownBadge({
  deadlineAt,
  onExpired,
}: MusafirPaymentCountdownBadgeProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const expiredCalledRef = React.useRef(false);

  useEffect(() => {
    if (!deadlineAt) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [deadlineAt]);

  const { expired, label } = deadlineAt
    ? formatRemainingCountdown(deadlineAt, nowMs)
    : { expired: false, label: 'بانتظار المهلة' };

  useEffect(() => {
    if (expired && !expiredCalledRef.current) {
      expiredCalledRef.current = true;
      onExpired?.();
    }
  }, [expired, onExpired]);

  if (!deadlineAt) return null;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold font-mono-tabular border ${
        expired
          ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          : 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
      }`}
    >
      {expired ? <AlertTriangle className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
      <span>{expired ? 'انتهت مهلة التحويل' : `المتبقي: ${label}`}</span>
    </span>
  );
}
