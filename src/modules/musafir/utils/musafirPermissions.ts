import {
  isLinkedProviderOwnerUid,
  isRealFirebaseProviderMode,
  resolveProviderLinkStatus,
  type VerifiedMusafirAdminSession,
} from '../storage/musafirAuth';
import type { MusafirActor } from '../storage/musafirDb';
import type {
  MusafirPermissionContext,
  MusafirPermissionMatrix,
} from '../types/musafir';

export type { MusafirPermissionContext, MusafirPermissionMatrix };

export interface ResolveMusafirPermissionsParams
  extends Omit<MusafirPermissionContext, 'actor' | 'adminIsAdmin'> {
  actor?: MusafirActor | { uid: string; label?: string; isAdmin?: boolean } | null;
  adminSession?: Pick<VerifiedMusafirAdminSession, 'uid' | 'isAdmin' | 'role'> | null;
  adminIsAdmin?: boolean;
}

/**
 * Single Source of Truth for Musafir role capabilities & ownership isolation.
 * - Admin authority (`canManageProviders`, `canEditCommission`, `canEditSettlements`)
 *   is resolved STRICTLY from the primary Firebase Admin session / `adminSession`,
 *   completely isolated from `musafir-provider-auth`.
 * - Provider trip operations (`canEditTrip`, `canTogglePublish`, `canArchiveOrDelete`)
 *   require either verified Admin OR matching `providerOwnerUid` with no mismatch.
 * - `pending_link` / `isActive: false` keeps read-only access visible with warning
 *   while locking customer publication (`published`), new order acceptance, and direct deletion when active bookings exist.
 */
export function resolveMusafirPermissions(
  params: ResolveMusafirPermissionsParams,
): MusafirPermissionMatrix {
  const isAdmin = Boolean(
    params.adminSession ? params.adminSession.isAdmin : params.adminIsAdmin ?? params.actor?.isAdmin,
  );

  const provider = params.provider ?? null;
  const trip = params.trip ?? null;

  const isFirebaseProv = provider
    ? isRealFirebaseProviderMode(provider.authLinkMode)
    : false;
  const linkStatus = provider ? resolveProviderLinkStatus(provider) : null;
  const isProviderRestricted = Boolean(
    provider && isFirebaseProv && (linkStatus === 'pending_link' || !provider.isActive),
  );

  let restrictionReason: string | undefined;
  if (isProviderRestricted && provider) {
    restrictionReason =
      linkStatus === 'pending_link'
        ? 'الحساب بحالة بانتظار الربط (pending_link): النشر للركاب واستقبال الطلبات والتسويات الحساسة مقفلة مؤقتاً.'
        : 'الحساب موقوف حالياً (isActive: false): النشر للركاب واستقبال الطلبات والتسويات الحساسة مقفلة لحين التفعيل من المسؤول.';
  }

  const provOwner = (provider?.ownerUid ?? '').trim();
  const tripOwner = (trip?.providerOwnerUid ?? '').trim();
  const activeSessionOwner = (
    params.activeProviderOwnerUid ??
    params.actor?.uid ??
    ''
  ).trim();

  let hasOwnerMismatch = false;
  let denialReason: string | undefined;

  if (trip && provider) {
    if (
      isFirebaseProv &&
      (!isLinkedProviderOwnerUid(provOwner) || !isLinkedProviderOwnerUid(tripOwner))
    ) {
      // Allow read/repair only if admin; non-admin fails owner match on unlinked trip
      if (!isAdmin) {
        hasOwnerMismatch = true;
        denialReason = 'الرحلة أو المكتب غير مربوط بـ providerOwnerUid موثّق.';
      }
    } else if (provOwner && tripOwner && provOwner !== tripOwner) {
      hasOwnerMismatch = true;
      denialReason = 'عدم تطابق معرّف المالك (providerOwnerUid) بين الرحلة والمكتب.';
    }
  }

  const effectiveTargetOwner = provOwner || tripOwner;

  let ownsTarget = isAdmin;
  if (!isAdmin) {
    if (!effectiveTargetOwner) {
      ownsTarget = false;
      denialReason = denialReason ?? 'يتطلب التحقق من جلسة المزوّد المالك (musafir-provider-auth).';
    } else if (isFirebaseProv) {
      ownsTarget =
        Boolean(activeSessionOwner) &&
        activeSessionOwner === effectiveTargetOwner &&
        !hasOwnerMismatch;
      if (!ownsTarget) {
        denialReason =
          denialReason ??
          'جلسة musafir-provider-auth الحالية لا تطابق معرّف المالك (providerOwnerUid).';
      }
    } else {
      ownsTarget =
        Boolean(activeSessionOwner) &&
        activeSessionOwner === effectiveTargetOwner &&
        !hasOwnerMismatch;
      if (!ownsTarget) {
        denialReason = denialReason ?? 'غير مصرّح بإدارة رحلات مزوّد آخر.';
      }
    }
  } else if (hasOwnerMismatch) {
    // Even admin cannot mutate conflicting owner records until owner alignment is resolved
    ownsTarget = false;
  }

  const canEditTrip = ownsTarget;
  const canArchiveOrDelete = ownsTarget;
  const canDirectDelete = Boolean(canArchiveOrDelete && !params.hasActiveReservations);

  const isCurrentlyPublished = (trip?.publicationStatus ?? 'published') === 'published';
  const canTogglePublish = Boolean(
    canEditTrip && (isCurrentlyPublished || !isProviderRestricted),
  );

  const canAcceptOrders = Boolean(!isProviderRestricted && (isAdmin || ownsTarget || !provider));

  return {
    canEditTrip,
    canTogglePublish,
    canArchiveOrDelete,
    canDirectDelete,
    canEditCommission: isAdmin,
    canManageProviders: isAdmin,
    canEditSettlements: isAdmin,
    canAcceptOrders,
    isProviderRestricted,
    restrictionReason,
    denialReason,
  };
}
