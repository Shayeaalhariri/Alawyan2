import { useState } from 'react';
import {
  Check,
  Copy,
  Package,
  Printer,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import {
  COLLECTED_BY_LABELS,
  CUSTOMER_TYPE_LABELS,
  GENDER_LABELS,
  VERIFICATION_STATUS_LABELS,
  type CollectedBy,
  type MusafirManifest,
} from '../types/musafir';
import { formatCurrencyAmount } from '../utils/musafirFinance';

interface MusafirManifestPrintViewProps {
  manifest: MusafirManifest;
  onClose: () => void;
}

export function formatManifestPlainText(manifest: MusafirManifest): string {
  const lines: string[] = [
    '=== كشف ركاب وطرود — خدمة مسافر (على وين) ===',
    `المسار: ${manifest.routeSummary}`,
    `الموعد: ${manifest.departureDate} الساعة ${manifest.departureTime}`,
    `المركبة: ${manifest.vehicleLabel} | اللوحة: ${manifest.plateNumber}`,
    `المزوّد: ${manifest.providerName} (${manifest.providerPhone})`,
    `حالة التوثيق: ${VERIFICATION_STATUS_LABELS[manifest.verificationStatus]}`,
    `السعة: ${manifest.occupiedSeats}/${manifest.seatsTotal}${manifest.isFullCharter ? ' (مركبة كاملة)' : ''}`,
    `محطات التوقف: ${manifest.stopsSummary.length > 0 ? manifest.stopsSummary.join(' - ') : 'رحلة مباشرة'}`,
    '',
    `--- أولاً: الركاب (${manifest.passengers.length}) ---`,
  ];

  if (manifest.passengers.length === 0) {
    lines.push('لا توجد حجوزات ركاب مسجلة محلياً.');
  } else {
    manifest.passengers.forEach((p, idx) => {
      lines.push(
        `${idx + 1}. ${p.fullName} | ${p.phone} | ${p.kind === 'full_vehicle' ? 'مركبة كاملة' : p.seatNumbers.join(', ')} | ${GENDER_LABELS[p.gender]} | ${p.boardingLabel} -> ${p.dropoffLabel} | هوية: ${p.idOrPassportNumber || 'غير مدخلة'} | ${p.channel === 'office_walk_in' ? 'شباك' : 'تطبيق'} | مرجع: ${p.referenceCode}`,
      );
    });
  }

  lines.push('');
  lines.push(`--- ثانياً: الطرود والرسائل (${manifest.shipments.length}) ---`);
  if (manifest.shipments.length === 0) {
    lines.push('لا توجد طرود مسجلة محلياً.');
  } else {
    manifest.shipments.forEach((s, idx) => {
      lines.push(
        `${idx + 1}. ${s.description} (${s.weightKg} كجم) | من: ${s.senderName} (${s.senderPhone}) -> إلى: ${s.recipientName} (${s.recipientPhone}) | وجهة: ${s.dropoffLabel} | تحصيل: ${s.codAmount > 0 ? formatCurrencyAmount(s.codAmount, s.currency) : 'لا يوجد'} | مرجع: ${s.referenceCode}`,
      );
    });
  }

  if (manifest.financialTotals.length > 0) {
    lines.push('');
    lines.push('--- الملخص المالي ---');
    manifest.financialTotals.forEach((ft) => {
      lines.push(
        `الإجمالي (${ft.currency}): ${formatCurrencyAmount(ft.subtotal, ft.currency)} | عمولة المنصة: ${formatCurrencyAmount(ft.commission, ft.currency)}`,
      );
    });
  }

  lines.push('');
  lines.push(`آخر تحديث: ${manifest.updatedAt}`);
  return lines.join('\n');
}

export function MusafirManifestPrintView({
  manifest,
  onClose,
}: MusafirManifestPrintViewProps) {
  const [copied, setCopied] = useState(false);

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const handleCopy = async () => {
    const text = formatManifestPlainText(manifest);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4 backdrop-blur-[2px] print:static print:bg-white print:p-0"
      role="dialog"
      aria-modal="true"
      aria-label="معاينة وطباعة كشف الركاب والطرود"
    >
      <div className="w-full sm:max-w-3xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl print:max-h-none print:max-w-none print:rounded-none print:border-0 print:shadow-none print:bg-white print:text-black">
        {/* Screen Toolbar (Hidden on Print) */}
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3.5 print:hidden">
          <div>
            <h2 className="font-display text-base font-extrabold text-slate-900 dark:text-white">
              معاينة كشف الركاب والطرود — نقاط التفتيش
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              جاهز للطباعة أو النسخ والعمل بدون إنترنت
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void handleCopy();
              }}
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
                  <span>نسخ النص</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handlePrint}
              className="min-h-[40px] px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة الكشف</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق معاينة الكشف"
              className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Document Body */}
        <div className="p-5 sm:p-6 space-y-5 text-slate-900 dark:text-slate-100 print:text-black print:p-2">
          {/* Document Header */}
          <div className="border-b-2 border-slate-900 dark:border-slate-700 print:border-black pb-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-bold text-teal-800 dark:text-teal-400 print:text-black">
                منصة «على وين» — خدمة مسافر للنقل بين المحافظات
              </div>
              <h3 className="font-display text-lg font-extrabold">
                كشف الركاب والشحنات: {manifest.routeSummary}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 print:text-black">
                المزوّد: {manifest.providerName} · <span className="font-mono-tabular">{manifest.providerPhone}</span>
                {' · '}
                <span className="inline-flex items-center gap-1 font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5 inline" />
                  {VERIFICATION_STATUS_LABELS[manifest.verificationStatus]}
                </span>
              </p>
            </div>

            <div className="text-xs space-y-0.5 sm:text-left font-mono-tabular shrink-0">
              <div>
                <span className="font-sans text-slate-500 print:text-black">الموعد: </span>
                <span className="font-bold">{manifest.departureDate} ({manifest.departureTime})</span>
              </div>
              <div>
                <span className="font-sans text-slate-500 print:text-black">اللوحة: </span>
                <span className="font-bold">{manifest.plateNumber}</span>
              </div>
              <div>
                <span className="font-sans text-slate-500 print:text-black">السعة: </span>
                <span className="font-bold">
                  {manifest.occupiedSeats} / {manifest.seatsTotal}
                  {manifest.isFullCharter ? ' (مركبة كاملة)' : ''}
                </span>
              </div>
            </div>
          </div>

          <div className="text-xs text-slate-600 dark:text-slate-400 print:text-black flex flex-wrap gap-x-3 gap-y-1">
            <span><strong>المركبة:</strong> {manifest.vehicleLabel}</span>
            <span>·</span>
            <span>
              <strong>محطات التوقف:</strong>{' '}
              {manifest.stopsSummary.length > 0 ? manifest.stopsSummary.join(' ← ') : 'مباشرة'}
            </span>
          </div>

          {/* Section 1: Passengers Table */}
          <div className="space-y-2">
            <h4 className="text-xs font-extrabold flex items-center gap-1.5">
              <Users className="w-4 h-4 text-teal-700 dark:text-teal-400 print:text-black" />
              <span>أولاً: كشف الركاب الفعليين ({manifest.passengers.length})</span>
            </h4>

            {manifest.passengers.length === 0 ? (
              <p className="text-xs text-slate-500 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-3">
                لا توجد حجوزات ركاب جديدة محفوظة محلياً في هذا الكشف بعد.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 print:border-black">
                <table className="w-full text-xs text-right border-collapse">
                  <thead className="bg-slate-100 dark:bg-slate-800 print:bg-slate-200 text-slate-700 dark:text-slate-200 print:text-black">
                    <tr>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">#</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">المقعد</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">اسم الراكب</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">الهاتف</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">الهوية/الجواز</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">التصنيف</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">الصعود ← النزول</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">المصدر</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 print:divide-slate-400">
                    {manifest.passengers.map((p, idx) => (
                      <tr key={p.bookingId}>
                        <td className="py-2 px-2.5 font-mono-tabular">{idx + 1}</td>
                        <td className="py-2 px-2.5 font-mono-tabular font-bold">
                          {p.kind === 'full_vehicle' ? 'مركبة كاملة' : p.seatNumbers.join(', ')}
                        </td>
                        <td className="py-2 px-2.5 font-semibold">{p.fullName}</td>
                        <td className="py-2 px-2.5 font-mono-tabular" dir="ltr">{p.phone}</td>
                        <td className="py-2 px-2.5 font-mono-tabular">{p.idOrPassportNumber || '—'}</td>
                        <td className="py-2 px-2.5">{GENDER_LABELS[p.gender]}</td>
                        <td className="py-2 px-2.5">{p.boardingLabel} ← {p.dropoffLabel}</td>
                        <td className="py-2 px-2.5">
                          {p.channel === 'office_walk_in' ? 'شباك مكتب' : CUSTOMER_TYPE_LABELS[p.customerType]}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Section 2: Separate Parcels / Shipments Table */}
          <div className="space-y-2 pt-2">
            <h4 className="text-xs font-extrabold flex items-center gap-1.5">
              <Package className="w-4 h-4 text-teal-700 dark:text-teal-400 print:text-black" />
              <span>ثانياً: الطرود والرسائل — مستقلة عن عداد المقاعد ({manifest.shipments.length})</span>
            </h4>

            {manifest.shipments.length === 0 ? (
              <p className="text-xs text-slate-500 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-3">
                لا توجد طرود أو رسائل مسجلة محلياً على هذه الرحلة.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 print:border-black">
                <table className="w-full text-xs text-right border-collapse">
                  <thead className="bg-slate-100 dark:bg-slate-800 print:bg-slate-200 text-slate-700 dark:text-slate-200 print:text-black">
                    <tr>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">#</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">المرجع</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">الوصف / الوزن</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">المرسِل</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">المستلِم</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">الوجهة</th>
                      <th className="py-2 px-2.5 font-bold border-b border-slate-200 dark:border-slate-700">تحصيل (COD)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 print:divide-slate-400">
                    {manifest.shipments.map((s, idx) => (
                      <tr key={s.bookingId}>
                        <td className="py-2 px-2.5 font-mono-tabular">{idx + 1}</td>
                        <td className="py-2 px-2.5 font-mono-tabular font-bold">{s.referenceCode}</td>
                        <td className="py-2 px-2.5">
                          {s.description}{' '}
                          <span className="font-mono-tabular">({s.weightKg} كجم)</span>
                        </td>
                        <td className="py-2 px-2.5">
                          {s.senderName} <span className="font-mono-tabular text-slate-500">({s.senderPhone})</span>
                        </td>
                        <td className="py-2 px-2.5">
                          {s.recipientName} <span className="font-mono-tabular text-slate-500">({s.recipientPhone})</span>
                        </td>
                        <td className="py-2 px-2.5">{s.dropoffLabel}</td>
                        <td className="py-2 px-2.5 font-mono-tabular font-semibold">
                          {s.codAmount > 0 ? formatCurrencyAmount(s.codAmount, s.currency) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Financial Reconciliation Summary */}
          {manifest.financialTotals.length > 0 && (
            <div className="border-t border-slate-200 dark:border-slate-800 print:border-black pt-3 space-y-1.5 text-xs">
              <div className="font-bold">ملخص التحصيل والعمولات (مفصول حسب العملة):</div>
              {manifest.financialTotals.map((ft) => (
                <div key={ft.currency} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-mono-tabular font-bold">
                    {formatCurrencyAmount(ft.subtotal, ft.currency)}
                  </span>
                  <span className="text-slate-500 print:text-black">
                    (عمولة المنصة: <span className="font-mono-tabular">{formatCurrencyAmount(ft.commission, ft.currency)}</span>)
                  </span>
                  {(Object.keys(ft.collectedByBreakdown) as CollectedBy[]).map((cb) => (
                    <span key={cb} className="text-slate-600 dark:text-slate-400 print:text-black">
                      · {COLLECTED_BY_LABELS[cb]}:{' '}
                      <span className="font-mono-tabular">
                        {formatCurrencyAmount(ft.collectedByBreakdown[cb] ?? 0, ft.currency)}
                      </span>
                    </span>
                  ))}
                </div>
              ))}
            </div>
          )}

          {/* Print Signatures Row */}
          <div className="hidden print:grid grid-cols-3 gap-6 pt-8 text-xs">
            <div className="border-t border-black pt-2 text-center">توقيع السائق</div>
            <div className="border-t border-black pt-2 text-center">ختم مكتب السفريات</div>
            <div className="border-t border-black pt-2 text-center">مراجعة نقطة التفتيش</div>
          </div>
        </div>
      </div>
    </div>
  );
}
