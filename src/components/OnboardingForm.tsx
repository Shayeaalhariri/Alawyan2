import React, { useState } from 'react';
import { signOut, type User } from 'firebase/auth';
import { CreditCard, Loader2, LogOut, MapPin, Phone, User as UserIcon } from 'lucide-react';
import { auth } from '../lib/firebase';
import { createUserProfile, extractPhoneFromAuthEmail } from '../services/userService';
import type { UserProfile } from '../types';
import { BrandLogo } from './BrandLogo';
import { captureAndSaveRegistrationLocation } from '../features/user-location-registry';
import {
  checkNationalIdAvailability,
  createPendingVerificationRequest,
  NATIONAL_ID_HELPER_TEXT_AR,
  NATIONAL_ID_LIMITS,
  sanitizeNationalIdInput,
  validateOptionalNationalId,
} from '../features/manual-verification';

interface OnboardingFormProps {
  firebaseUser: User;
  onCompleted: (profile: UserProfile) => void;
}

export const OnboardingForm: React.FC<OnboardingFormProps> = ({
  firebaseUser,
  onCompleted,
}) => {
  const directPhoneFromEmail = extractPhoneFromAuthEmail(firebaseUser.email);
  const isLegacyPhoneAuth = firebaseUser.providerData.some((p) => p.providerId === 'phone');
  const isPhoneAuth = isLegacyPhoneAuth || Boolean(directPhoneFromEmail);
  const initialPhone = firebaseUser.phoneNumber || directPhoneFromEmail || '';
  const phoneLocked = Boolean(firebaseUser.phoneNumber || directPhoneFromEmail);

  const [fullName, setFullName] = useState(firebaseUser.displayName || '');
  const [phone, setPhone] = useState(initialPhone);
  const [nationalId, setNationalId] = useState('');
  const [address, setAddress] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanNationalId = sanitizeNationalIdInput(nationalId);
    const idValidationErr = validateOptionalNationalId(cleanNationalId);
    if (idValidationErr) {
      setErrorMsg(idValidationErr);
      return;
    }

    setSubmitting(true);
    try {
      if (cleanNationalId) {
        const idCheck = await checkNationalIdAvailability(cleanNationalId, firebaseUser.uid);
        if (!idCheck.available) {
          setErrorMsg(idCheck.reason || 'رقم البطاقة الشخصية مسجّل بالفعل.');
          return;
        }
      }

      const profile = await createUserProfile({
        uid: firebaseUser.uid,
        fullName,
        phone,
        email: directPhoneFromEmail ? '' : firebaseUser.email || '',
        address,
        authProvider: isPhoneAuth ? 'phone' : 'google',
        phoneVerified: isLegacyPhoneAuth && Boolean(firebaseUser.phoneNumber),
      });
      await createPendingVerificationRequest(profile, cleanNationalId);
      void captureAndSaveRegistrationLocation(profile);
      onCompleted(profile);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ بيانات الحساب.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
          <BrandLogo size="md" showSubtitle />
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>خروج</span>
          </button>
        </div>

        <div className="mt-6">
          <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
            استكمال بيانات الحساب الجديد
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            أدخل بياناتك الأساسية لاستكمال حسابك في منصة «على وين». الحقول المميزة بنجمة (*) إجبارية.
          </p>
        </div>

        {errorMsg && (
          <div className="mt-4 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3.5 text-xs text-rose-800 dark:text-rose-200">
            {errorMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              الاسم الكامل *
            </label>
            <div className="relative">
              <UserIcon className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
              <input
                type="text"
                required
                minLength={2}
                maxLength={100}
                placeholder="مثال: أحمد محمد علي"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-10 pl-4 py-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[46px]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              رقم الهاتف *
            </label>
            <div className="relative">
              <Phone className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
              <input
                type="tel"
                dir="ltr"
                required
                disabled={phoneLocked}
                placeholder="771234567"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-10 pl-4 py-3 text-sm text-slate-900 dark:text-white font-mono-tabular focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-70 min-h-[46px]"
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              لكل رقم هاتف حساب واحد فقط داخل المنصة؛ لا يُسمح بتسجيل أكثر من حساب بنفس الرقم.
            </p>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              رقم البطاقة الشخصية (اختياري)
            </label>
            <div className="relative">
              <CreditCard className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                maxLength={NATIONAL_ID_LIMITS.MAX_LEN}
                placeholder="مثال: 01012345678"
                value={nationalId}
                onChange={(e) => setNationalId(sanitizeNationalIdInput(e.target.value))}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-10 pl-4 py-3 text-sm text-slate-900 dark:text-white font-mono-tabular focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[46px]"
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              {NATIONAL_ID_HELPER_TEXT_AR}
            </p>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              عنوان السكن (اختياري)
            </label>
            <div className="relative">
              <MapPin className="h-4 w-4 text-slate-400 absolute right-3.5 top-3.5" />
              <input
                type="text"
                maxLength={200}
                placeholder="مثال: عدن - المعلا - الشارع الرئيسي"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pr-10 pl-4 py-3 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-600 min-h-[46px]"
              />
            </div>
          </div>

          {!directPhoneFromEmail && firebaseUser.email && (
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400 flex items-center justify-between">
              <span>البريد الإلكتروني المسجل</span>
              <span className="font-mono-tabular text-slate-800 dark:text-slate-200" dir="ltr">
                {firebaseUser.email}
              </span>
            </div>
          )}

          <p className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
            ملاحظة: يتم طلب تحديد الموقع لمرة واحدة عند إنشاء الحساب لأغراض التوثيق وإدارة النظام فقط (لن يعطل ذلك التسجيل عند الرفض أو عدم التوفر).
          </p>

          <button
            type="submit"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white py-3.5 px-5 text-sm font-bold shadow-sm transition-colors disabled:opacity-50 min-h-[48px] cursor-pointer"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>حفظ البيانات والمتابعة إلى سياسة الاستخدام</span>
          </button>
        </form>
      </div>
    </div>
  );
};
