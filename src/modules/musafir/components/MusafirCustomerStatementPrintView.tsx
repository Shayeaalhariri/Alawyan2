import { useState } from 'react';
import { Check, Copy, MessageCircle, Printer, Share2, X } from 'lucide-react';
import {
  CUSTOMER_LEDGER_STATUS_LABELS,
  LEDGER_ENTRY_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  type MusafirProvider,
} from '../types/musafir';
import { formatCurrencyAmount } from '../utils/musafirFinance';
import type { CustomerCurrencyStatement } from '../utils/musafirLedger';

interface MusafirCustomerStatementPrintViewProps {
  provider: MusafirProvider;
  statement: CustomerCurrencyStatement;
  onClose: () => void;
  onNotify?: (msg: string, tone?: 'info' | 'error' | 'warning') => void;
}

export function buildWhatsAppStatementUrl(
  provider: MusafirProvider,
  statement: CustomerCurrencyStatement,
): string {
  const text = formatCustomerStatementPlainText(provider, statement);
  const digits = statement.customerPhone.replace(/\D+/g, '');
  const intlDigits =
    digits.startsWith('00967')
      ? digits.slice(2)
      : digits.startsWith('967')
        ? digits
        : digits.startsWith('0')
          ? `967${digits.slice(1)}`
          : digits.length === 9
            ? `967${digits}`
            : digits;
  const encoded = encodeURIComponent(text);
  return intlDigits ? `https://wa.me/${intlDigits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function formatCustomerStatementPlainText(
  provider: MusafirProvider,
  statement: CustomerCurrencyStatement,
): string {
  const netLabel =
    statement.netBalance > 0
      ? `عليه ${formatCurrencyAmount(statement.netBalance, statement.currency)}`
      : statement.netBalance < 0
        ? `له رصيد دائن ${formatCurrencyAmount(Math.abs(statement.netBalance), statement.currency)}`
        : 'مسدّد بالكامل (0)';

  const lines: string[] = [
    `=== كشف حساب عميل — ${provider.name} (على وين / مسافر) ===`,
    `العميل: ${statement.customerName} | الهاتف: ${statement.customerPhone}`,
    `العملة: ${statement.currency} | الحالة: ${CUSTOMER_LEDGER_STATUS_LABELS[statement.status]}`,
    `إجمالي مدين: ${formatCurrencyAmount(statement.totalDebit, statement.currency)}`,
    `إجمالي دائن: ${formatCurrencyAmount(statement.totalCredit, statement.currency)}`,
    `الرصيد النهائي: ${netLabel}`,
    '',
    '--- سجل الحركات (التاريخ | البيان | مدين | دائن | الرصيد) ---',
  ];

  statement.lines.forEach((line, idx) => {
    const e = line.entry;
    const payLabel = e.paymentMethod ? ` [${PAYMENT_METHOD_LABELS[e.paymentMethod]}]` : '';
    lines.push(
      `${idx + 1}. ${e.entryDate} | ${e.description}${payLabel} | مدين: ${formatCurrencyAmount(e.debitAmount, statement.currency)} | دائن: ${formatCurrencyAmount(e.creditAmount, statement.currency)} | الرصيد: ${formatCurrencyAmount(line.runningBalance, statement.currency)}`,
    );
  });

  lines.push('');
  lines.push(`تاريخ الإصدار: ${new Date().toISOString().slice(0, 10)}`);
  return lines.join('\n');
}

export function MusafirCustomerStatementPrintView({
  provider,
  statement,
  onClose,
  onNotify,
}: MusafirCustomerStatementPrintViewProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const text = formatCustomerStatementPlainText(provider, statement);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      onNotify?.('تم نسخ كشف حساب العميل إلى الحافظة.', 'info');
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  const handleShare = async () => {
    const text = formatCustomerStatementPlainText(provider, statement);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `كشف حساب ${statement.customerName} — ${provider.name}`,
          text,
        });
        return;
      } catch {
        // User cancelled or share unsupported — fall back to copy
      }
    }
    await handleCopy();
  };

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4 backdrop-blur-[2px] print:static print:bg-white print:p-0"
      role="dialog"
      aria-modal="true"
      aria-label="معاينة وطباعة كشف حساب العميل"
    >
      <div className="w-full sm:max-w-3xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl print:max-h-none print:max-w-none print:rounded-none print:border-0 print:shadow-none print:bg-white print:text-black">
        {/* Toolbar */}
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3.5 print:hidden">
          <div>
            <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
              كشف حساب العميل — {statement.customerName}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
              {statement.customerPhone} · {statement.currency}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={buildWhatsAppStatementUrl(provider, statement)}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[40px] px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>واتساب</span>
            </a>

            <button
              type="button"
              onClick={() => void handleShare()}
              className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>مشاركة</span>
            </button>

            <button
              type="button"
              onClick={() => void handleCopy()}
              className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>تم النسخ</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>نسخ</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="min-h-[40px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق كشف الحساب"
              className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Statement Body */}
        <div className="p-5 sm:p-6 space-y-5 text-slate-900 dark:text-slate-100 print:text-black print:p-2">
          <div className="border-b-2 border-slate-900 dark:border-slate-700 print:border-black pb-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-bold text-teal-800 dark:text-teal-400 print:text-black">
                {provider.name} — خدمة مسافر (على وين)
              </div>
              <h3 className="font-display text-lg font-extrabold">
                كشف حساب تفصيلي: {statement.customerName}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 print:text-black flex flex-wrap items-center gap-x-2">
                <span className="font-mono-tabular" dir="ltr">{statement.customerPhone}</span>
                <span>·</span>
                <span>العملة: <strong>{statement.currency}</strong></span>
                <span>·</span>
                <span>الحالة: <strong>{CUSTOMER_LEDGER_STATUS_LABELS[statement.status]}</strong></span>
              </p>
            </div>

            <div className="text-xs space-y-1 sm:text-left font-mono-tabular shrink-0">
              <div>
                <span className="font-sans text-slate-500 print:text-black">إجمالي مدين: </span>
                <span className="font-bold">{formatCurrencyAmount(statement.totalDebit, statement.currency)}</span>
              </div>
              <div>
                <span className="font-sans text-slate-500 print:text-black">إجمالي دائن: </span>
                <span className="font-bold">{formatCurrencyAmount(statement.totalCredit, statement.currency)}</span>
              </div>
              <div>
                <span className="font-sans text-slate-500 print:text-black">الرصيد الصافي: </span>
                <span className="font-extrabold">
                  {statement.netBalance > 0
                    ? `عليه ${formatCurrencyAmount(statement.netBalance, statement.currency)}`
                    : statement.netBalance < 0
                      ? `له ${formatCurrencyAmount(Math.abs(statement.netBalance), statement.currency)}`
                      : formatCurrencyAmount(0, statement.currency)}
                </span>
              </div>
            </div>
          </div>

          {/* Desktop / Print Table */}
          <div className="hidden sm:block print:block overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 print:border-black">
            <table className="w-full text-xs text-right border-collapse">
              <thead className="bg-slate-100 dark:bg-slate-800 print:bg-slate-200 text-slate-700 dark:text-slate-200 print:text-black">
                <tr>
                  <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">التاريخ</th>
                  <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">نوع الحركة</th>
                  <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">البيان</th>
                  <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">مدين (عليه)</th>
                  <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">دائن (له)</th>
                  <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">الرصيد</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 print:divide-slate-400">
                {statement.lines.map((line) => (
                  <tr key={line.entry.id}>
                    <td className="py-2 px-2.5 font-mono-tabular whitespace-nowrap">{line.entry.entryDate}</td>
                    <td className="py-2 px-2.5 whitespace-nowrap">
                      {LEDGER_ENTRY_TYPE_LABELS[line.entry.entryType]}
                    </td>
                    <td className="py-2 px-2.5">
                      {line.entry.description}
                      {line.entry.paymentMethod && (
                        <span className="text-[11px] text-slate-500 print:text-black block">
                          {PAYMENT_METHOD_LABELS[line.entry.paymentMethod]}
                          {line.entry.transferRef ? ` · مرجع: ${line.entry.transferRef}` : ''}
                        </span>
                      )}
                      {line.entry.reversalOfEntryId && (
                        <span className="text-[10px] font-mono-tabular text-amber-800 dark:text-amber-300 print:text-black block">
                          عكس للمرجع: {line.entry.reversalOfEntryId}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-2.5 font-mono-tabular font-semibold">
                      {line.entry.debitAmount > 0
                        ? formatCurrencyAmount(line.entry.debitAmount, statement.currency)
                        : '—'}
                    </td>
                    <td className="py-2 px-2.5 font-mono-tabular font-semibold text-emerald-700 dark:text-emerald-400 print:text-black">
                      {line.entry.creditAmount > 0
                        ? formatCurrencyAmount(line.entry.creditAmount, statement.currency)
                        : '—'}
                    </td>
                    <td className="py-2 px-2.5 font-mono-tabular font-extrabold whitespace-nowrap">
                      {formatCurrencyAmount(line.runningBalance, statement.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Screen Stacked Cards */}
          <div className="sm:hidden print:hidden space-y-2">
            {statement.lines.map((line) => (
              <div
                key={line.entry.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">{LEDGER_ENTRY_TYPE_LABELS[line.entry.entryType]}</span>
                  <span className="font-mono-tabular text-slate-500">{line.entry.entryDate}</span>
                </div>
                <p className="text-slate-700 dark:text-slate-300">{line.entry.description}</p>
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 font-mono-tabular">
                  <span>
                    مدين: {line.entry.debitAmount > 0 ? formatCurrencyAmount(line.entry.debitAmount, statement.currency) : '—'}
                  </span>
                  <span>
                    دائن: {line.entry.creditAmount > 0 ? formatCurrencyAmount(line.entry.creditAmount, statement.currency) : '—'}
                  </span>
                  <span className="font-extrabold">
                    الرصيد: {formatCurrencyAmount(line.runningBalance, statement.currency)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
