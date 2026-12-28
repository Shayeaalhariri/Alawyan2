import type { UserRole } from '../../types';

export type RegistrationLocationPermissionStatus =
  | 'granted'
  | 'denied'
  | 'unavailable'
  | 'timeout';

export const REGISTRATION_LOCATION_COLLECTION = 'user_registration_locations';
export const PENDING_REG_LOCATION_PREFIX = 'alawayn_pending_reg_location_v1_';

export const REG_LOCATION_LIMITS = {
  PLATFORM_MAX: 120,
  UA_SUMMARY_MAX: 160,
  SCREEN_SIZE_MAX: 40,
  TIMEZONE_MAX: 80,
  ACCURACY_MAX_METERS: 100000,
  GEOLOCATION_TIMEOUT_MS: 15000,
} as const;

export const PERMISSION_STATUS_LABELS: Record<
  RegistrationLocationPermissionStatus,
  { label: string; badgeClass: string; description: string }
> = {
  granted: {
    label: 'تم السماح بالموقع',
    badgeClass:
      'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300',
    description: 'تم التقاط الإحداثيات الجغرافية بنجاح وقت إنشاء الحساب.',
  },
  denied: {
    label: 'تم رفض الإذن',
    badgeClass:
      'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300',
    description: 'رفض المستخدم إذن الوصول إلى الموقع الجغرافي في المتصفح أثناء التسجيل.',
  },
  timeout: {
    label: 'انتهت المهلة',
    badgeClass:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300',
    description: 'انتهت مهلة انتظار إشارة GPS/الموقع دون الحصول على إحداثيات.',
  },
  unavailable: {
    label: 'غير متاح',
    badgeClass:
      'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
    description: 'خدمة تحديد الموقع غير متوفرة أو لم يتمكن الجهاز من قراءة الموقع.',
  },
};

export interface RegistrationLocationPayload {
  uid: string;
  role: UserRole;
  lat: number | null;
  lng: number | null;
  accuracyMeters: number | null;
  permissionStatus: RegistrationLocationPermissionStatus;
  source: 'registration';
  platform: string;
  userAgentSummary: string;
  screenSize: string;
  timezone: string;
  onlineStatus: boolean;
}

export interface UserRegistrationLocationRecord extends RegistrationLocationPayload {
  capturedAt: unknown;
}
