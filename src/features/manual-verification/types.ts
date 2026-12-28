import type { AuthProviderType } from '../../types';

export type VerificationRequestStatus = 'pending' | 'approved' | 'rejected';

export const VERIFICATION_REQUESTS_COLLECTION = 'user_verification_requests';
export const NATIONAL_ID_REGISTRY_COLLECTION = 'national_id_registry';

export const NATIONAL_ID_LIMITS = {
  MIN_LEN: 4,
  MAX_LEN: 30,
  DIGITS_REGEX: /^[0-9]{4,30}$/,
  REJECTION_REASON_MAX: 300,
} as const;

export const NATIONAL_ID_HELPER_TEXT_AR =
  'اختياري — يسرّع عملية توثيق وقبول حسابك ويضمن أمان المنصة';

export const VERIFICATION_STATUS_LABELS: Record<
  VerificationRequestStatus,
  { label: string; badgeClass: string }
> = {
  pending: {
    label: 'قيد المراجعة',
    badgeClass:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300',
  },
  approved: {
    label: 'تم القبول',
    badgeClass:
      'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  rejected: {
    label: 'مرفوض',
    badgeClass:
      'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300',
  },
};

export interface UserVerificationRequest {
  uid: string;
  fullName: string;
  phone: string;
  nationalId: string;
  authProvider: AuthProviderType;
  status: VerificationRequestStatus;
  rejectionReason: string;
  submittedAtIso: string;
  reviewedBy: string;
  submittedAt?: unknown;
  reviewedAt?: unknown;
  updatedAt?: unknown;
}
