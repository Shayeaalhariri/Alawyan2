import React, { useState } from 'react';
import { Building2, Clock, Copy, Plus, Power, Save, CheckCircle2 } from 'lucide-react';
import type { MusafirBankAccount, MusafirProvider } from '../types/musafir';
import { updateMusafirProviderBanks, type MusafirActor } from '../storage/musafirDb';

interface MusafirProviderBanksPanelProps {
  provider: MusafirProvider;
  actor: MusafirActor;
  onSaved: () => void;
  onNotify?: (text: string, tone?: 'info' | 'warning' | 'error') => void;
}

export function MusafirProviderBanksPanel({
  provider,
  actor,
  onSaved,
  onNotify,
}: MusafirProviderBanksPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [banks, setBanks] = useState<MusafirBankAccount[]>(() => provider.banks ?? []);
  const [deadlineMinutes, setDeadlineMinutes] = useState<number>(
    provider.defaultPaymentDeadlineMinutes ?? 60,
  );
  const [newBankName, setNewBankName] = useState('');
  const [newAccountNumber, setNewAccountNumber] = useState('');
  const [newBeneficiary, setNewBeneficiary] = useState('');
  const [newNote, setNewNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const activeCount = banks.filter((b) => b.isActive).length;

  const handleToggleBank = (id: string) => {
    setBanks((prev) => prev.map((b) => (b.id === id ? { ...b, isActive: !b.isActive } : b)));
  };

  const handleAddBank = () => {
    const bankName = newBankName.trim();
    const accountNumber = newAccountNumber.trim();
    if (!bankName || !accountNumber) {
      setFeedback({ tone: 'err', text: 'يرجى إدخال اسم البنك / المحفظة ورقم الحساب.' });
      return;
    }
    const next: MusafirBankAccount = {
      id: `bank_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      bankName,
      accountNumber,
      beneficiaryName: newBeneficiary.trim() || undefined,
      note: newNote.trim() || undefined,
      isActive: true,
    };
    setBanks((prev) => [...prev, next]);
    setNewBankName('');
    setNewAccountNumber('');
    setNewBeneficiary('');
    setNewNote('');
    setFeedback(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    const res = await updateMusafirProviderBanks(
      provider.id,
      {
        banks,
        defaultPaymentDeadlineMinutes: deadlineMinutes,
      },
      actor,
    );
    setSaving(false);
    if (res.ok) {
      setFeedback({ tone: 'ok', text: res.message });
      onNotify?.(res.message, 'info');
      onSaved();
    } else {
      setFeedback({ tone: 'err', text: res.message });
      onNotify?.(res.message, 'error');
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 flex items-center justify-center shrink-0">
            <Building2 className="w-4 h-4 text-teal-700 dark:text-teal-300" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-extrabold text-slate-900 dark:text-white truncate">
              الحسابات البنكية ومهلة التحويل المالي
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {activeCount} مفعّل من {banks.length} حساب · المهلة الافتراضية: {deadlineMinutes} دقيقة
            </div>
          </div>
        </div>
        <span className="text-xs font-bold text-teal-700 dark:text-teal-300 shrink-0">
          {expanded ? 'إخفاء' : 'إدارة الحسابات'}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-slate-200 dark:border-slate-800 p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 p-3">
            <label className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200">
              <Clock className="w-4 h-4 text-teal-700 dark:text-teal-300" />
              <span>مهلة التحويل المالي الافتراضية (دقيقة):</span>
            </label>
            <input
              type="number"
              min={5}
              max={10080}
              value={deadlineMinutes}
              onChange={(e) => setDeadlineMinutes(Math.max(5, Math.min(10080, Number(e.target.value) || 60)))}
              className="w-28 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 text-xs font-bold text-slate-900 dark:text-white font-mono-tabular"
            />
          </div>

          <div className="space-y-2">
            {banks.length === 0 ? (
              <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800 rounded-xl px-3 py-2.5">
                لا توجد حسابات بنكية مضافة بعد. أضف حساباً بنكياً واحداً على الأقل ليظهر للركاب عند القبول المبدئي.
              </p>
            ) : (
              banks.map((b) => (
                <div
                  key={b.id}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 ${
                    b.isActive
                      ? 'border-teal-200 dark:border-teal-800 bg-teal-50/40 dark:bg-teal-950/25'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 opacity-75'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900 dark:text-white">
                      <span>{b.bankName}</span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                          b.isActive
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {b.isActive ? 'مفعّل' : 'موقوف'}
                      </span>
                    </div>
                    <div className="text-xs font-mono-tabular font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <span dir="ltr">{b.accountNumber}</span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(b.accountNumber);
                          onNotify?.(`تم نسخ رقم حساب ${b.bankName}.`, 'info');
                        }}
                        aria-label={`نسخ رقم حساب ${b.bankName}`}
                        className="p-0.5 text-slate-500 hover:text-teal-700 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {(b.beneficiaryName || b.note) && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-400">
                        {b.beneficiaryName ? `باسم: ${b.beneficiaryName}` : ''}
                        {b.beneficiaryName && b.note ? ' · ' : ''}
                        {b.note ?? ''}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleBank(b.id)}
                    className={`min-h-[36px] px-3 rounded-xl text-[11px] font-bold border flex items-center gap-1.5 cursor-pointer transition-colors ${
                      b.isActive
                        ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                        : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{b.isActive ? 'تعطيل (دون حذف)' : 'إعادة تفعيل'}</span>
                  </button>
                </div>
              ))
            )}
          </div>

          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-3 space-y-2.5">
            <div className="text-xs font-extrabold text-slate-800 dark:text-slate-200">
              إضافة حساب بنكي / محفظة مالية جديدة
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={newBankName}
                onChange={(e) => setNewBankName(e.target.value)}
                placeholder="اسم البنك / المحفظة (مثال: الكريمي / العمقي)"
                className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="text"
                dir="ltr"
                value={newAccountNumber}
                onChange={(e) => setNewAccountNumber(e.target.value)}
                placeholder="رقم الحساب / IBAN"
                className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-mono-tabular text-slate-900 dark:text-white"
              />
              <input
                type="text"
                value={newBeneficiary}
                onChange={(e) => setNewBeneficiary(e.target.value)}
                placeholder="اسم المستفيد (اختياري)"
                className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="text"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="ملاحظة للمحول (اختياري)"
                className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleAddBank}
                className="min-h-[38px] px-3.5 rounded-xl border border-teal-300 dark:border-teal-700 bg-teal-50 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة للقائمة</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="min-h-[38px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'جارٍ الحفظ...' : 'حفظ الحسابات البنكية'}</span>
              </button>
            </div>
          </div>

          {feedback && (
            <div
              role="status"
              className={`rounded-xl px-3 py-2 text-xs font-bold flex items-center gap-1.5 border ${
                feedback.tone === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
              }`}
            >
              {feedback.tone === 'ok' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
              <span>{feedback.text}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
