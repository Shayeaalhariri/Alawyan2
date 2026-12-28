import React from 'react';
import { UserCheck } from 'lucide-react';
import type { UserProfile } from '../../types';
import { AdminVerificationRequestsSection } from './AdminVerificationRequestsSection';

export interface PendingVerificationsPageProps {
  currentUser: UserProfile;
  isOnline: boolean;
  onPendingCountChange?: (count: number) => void;
}

export const PendingVerificationsPage: React.FC<PendingVerificationsPageProps> = ({
  currentUser,
  isOnline,
  onPendingCountChange,
}) => {
  return (
    <div dir="rtl" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-sm">
            <UserCheck className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
              طلبات التسجيل الجديدة
            </h1>
            <p className="mt-0.5 text-xs sm:text-sm text-slate-600 dark:text-slate-400">
              مراجعة وتأكيد الحسابات الجديدة يدوياً، التواصل عبر واتساب، واتخاذ قرار القبول أو الرفض مع السبب.
            </p>
          </div>
        </div>
      </div>

      <AdminVerificationRequestsSection
        currentUser={currentUser}
        isOnline={isOnline}
        onPendingCountChange={onPendingCountChange}
      />
    </div>
  );
};
