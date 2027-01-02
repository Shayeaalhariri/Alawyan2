export type MusafirTripMode = 'local' | 'musafir';

export type ProviderType =
  | 'agency'
  | 'personal_bus'
  | 'private_car'
  | 'hybrid_fleet';

export type VehicleCategory =
  | 'sedan'
  | 'suv_4wd'
  | 'van_hiace'
  | 'minibus_coaster'
  | 'coach_bus';

export type BookingModel =
  | 'seat_fixed'
  | 'seat_negotiable'
  | 'full_vehicle_fixed'
  | 'full_vehicle_negotiable'
  | 'parcel_plus_seat';

export type CustomerType =
  | 'app_user'
  | 'guest_visitor'
  | 'walk_in'
  | 'corporate_client';

export type CurrencyCode = 'YER' | 'SAR' | 'USD';

export type CollectedBy = 'platform' | 'office' | 'driver';

export type SettlementStatus = 'unsettled' | 'settled' | 'disputed';

export type VerificationStatus =
  | 'draft'
  | 'pending_docs'
  | 'under_review'
  | 'verified'
  | 'suspended'
  | 'expired_docs';

export type SeatStatus = 'available' | 'held' | 'booked' | 'charter_locked';

export type PassengerGender = 'male' | 'female' | 'family' | 'unspecified';

export type BookingKind = 'seat' | 'full_vehicle' | 'parcel';

export type BookingStatus =
  | 'confirmed'
  | 'pending_negotiation'
  | 'awaiting_payment'
  | 'held'
  | 'departed'
  | 'transferred'
  | 'no_show'
  | 'rejected'
  | 'cancelled'
  | 'cancelled_payment_timeout';

export type BookingPaymentStatus =
  | 'unpaid'
  | 'awaiting_payment'
  | 'submitted'
  | 'confirmed'
  | 'timed_out';

export interface MusafirBankAccount {
  id: string;
  bankName: string;
  accountNumber: string;
  beneficiaryName?: string;
  note?: string;
  isActive: boolean;
}

export type MusafirFilterTab = 'all' | 'agency' | 'personal_bus' | 'private_car';

export type MusafirCityId =
  | 'aden'
  | 'mukalla'
  | 'seiyun'
  | 'taiz'
  | 'sanaa'
  | 'ataq'
  | 'zanjibar'
  | 'lawdar'
  | 'lahj'
  | 'al_bayda';

export interface MusafirCity {
  cityId: MusafirCityId;
  nameAr: string;
  governorateAr: string;
  isPrimaryHub: boolean;
}

export interface MusafirStop {
  cityId: MusafirCityId;
  label: string;
  estimatedTime: string;
  pickupAllowed: boolean;
  dropoffAllowed: boolean;
}

export type MusafirProviderRole = 'musafir_provider';

export type ProviderAuthLinkMode = 'firebase_auth' | 'local_sandbox' | 'local_demo';

export type ProviderLinkStatus = 'linked' | 'pending_link' | 'sandbox';

export type CommissionMode = 'percentage' | 'fixed_per_seat';

export type TripPublicationStatus = 'draft' | 'published' | 'paused' | 'archived';

export interface MusafirPermissionMatrix {
  canEditTrip: boolean;
  canTogglePublish: boolean;
  canArchiveOrDelete: boolean;
  canDirectDelete: boolean;
  canEditCommission: boolean;
  canManageProviders: boolean;
  canEditSettlements: boolean;
  canAcceptOrders: boolean;
  isProviderRestricted: boolean;
  restrictionReason?: string;
  denialReason?: string;
}

export interface MusafirPermissionContext {
  actor?: { uid: string; label?: string; isAdmin?: boolean } | null;
  adminIsAdmin?: boolean;
  provider?: Pick<
    MusafirProvider,
    'id' | 'ownerUid' | 'authLinkMode' | 'linkStatus' | 'isActive'
  > | null;
  trip?: Pick<MusafirTrip, 'id' | 'providerId' | 'providerOwnerUid' | 'publicationStatus'> | null;
  activeProviderOwnerUid?: string | null;
  activeAuthMode?: 'firebase_auth' | 'local_sandbox' | null;
  hasActiveReservations?: boolean;
}

export interface MusafirProvider {
  id: string;
  ownerUid: string;
  username: string;
  authEmail?: string;
  role: MusafirProviderRole;
  authLinkMode: ProviderAuthLinkMode;
  linkStatus?: ProviderLinkStatus;
  linkedAt?: string;
  isActive: boolean;
  name: string;
  providerType: ProviderType;
  verificationStatus: VerificationStatus;
  phone: string;
  branchCityId: MusafirCityId;
  officeAddress?: string;
  stationLabel?: string;
  vehicleCategory?: VehicleCategory;
  seatCapacity?: number;
  allowFullCharter?: boolean;
  supportsParcels?: boolean;
  supportsSeatSharing?: boolean;
  supportsPrivateRide?: boolean;
  rating: number;
  completedTrips: number;
  commissionRate: number; // e.g. 0.08 = 8% (legacy / derived rate 0..0.5)
  commissionMode?: CommissionMode;
  commissionValue?: number; // percentage (0..50) OR fixed amount per seat in commissionCurrency
  commissionCurrency?: CurrencyCode;
  defaultCollectedBy: CollectedBy;
  lockedUntilDate?: string;
  lockedAt?: string;
  lockedByLabel?: string;
  banks?: MusafirBankAccount[];
  defaultPaymentDeadlineMinutes?: number;
  notes?: string;
}

export interface MusafirCreateProviderInput {
  id?: string;
  ownerUid?: string;
  username: string;
  authEmail?: string;
  authLinkMode: ProviderAuthLinkMode;
  linkStatus?: ProviderLinkStatus;
  linkedAt?: string;
  isActive: boolean;
  name: string;
  providerType: ProviderType;
  verificationStatus: VerificationStatus;
  phone: string;
  branchCityId: MusafirCityId;
  officeAddress?: string;
  stationLabel?: string;
  vehicleCategory?: VehicleCategory;
  seatCapacity?: number;
  allowFullCharter?: boolean;
  supportsParcels?: boolean;
  supportsSeatSharing?: boolean;
  supportsPrivateRide?: boolean;
  commissionRate: number;
  commissionMode?: CommissionMode;
  commissionValue?: number;
  commissionCurrency?: CurrencyCode;
  defaultCollectedBy: CollectedBy;
  notes?: string;
}

export interface MusafirCreateTripInput {
  providerId: string;
  providerOwnerUid?: string;
  originCityId: MusafirCityId;
  destinationCityId: MusafirCityId;
  departureDate: string;
  departureTime: string;
  estimatedDurationLabel?: string;
  vehicleCategory: VehicleCategory;
  vehicleModelLabel: string;
  plateNumber: string;
  bookingModel: BookingModel;
  currency: CurrencyCode;
  seatPrice: number;
  fullCharterPrice?: number;
  allowFullCharter: boolean;
  supportsParcels: boolean;
  parcelBasePrice?: number;
  parcelPerKgPrice?: number;
  maxParcelWeightKg?: number;
  totalSeats: number;
  tripScope?: MusafirTripScope;
  publicationStatus?: TripPublicationStatus;
  requiredDocumentType?: RequiredDocumentType;
  commissionMode?: CommissionMode;
  commissionValue?: number;
  commissionCurrency?: CurrencyCode;
  paymentDeadlineMinutes?: number;
  notes?: string;
}

export interface MusafirUpdateTripInput {
  tripId: string;
  providerId?: string;
  providerOwnerUid?: string;
  originCityId?: MusafirCityId;
  destinationCityId?: MusafirCityId;
  departureDate?: string;
  departureTime?: string;
  estimatedDurationLabel?: string;
  vehicleCategory?: VehicleCategory;
  vehicleModelLabel?: string;
  plateNumber?: string;
  bookingModel?: BookingModel;
  currency?: CurrencyCode;
  seatPrice?: number;
  fullCharterPrice?: number;
  allowFullCharter?: boolean;
  supportsParcels?: boolean;
  parcelBasePrice?: number;
  parcelPerKgPrice?: number;
  maxParcelWeightKg?: number;
  totalSeats?: number;
  tripScope?: MusafirTripScope;
  publicationStatus?: TripPublicationStatus;
  requiredDocumentType?: RequiredDocumentType;
  commissionMode?: CommissionMode;
  commissionValue?: number;
  commissionCurrency?: CurrencyCode;
  paymentDeadlineMinutes?: number;
  notes?: string;
}

export interface MusafirSeat {
  seatNumber: string;
  row: number;
  col: number;
  status: SeatStatus;
  label?: string;
  reservedByBookingId?: string;
  holdExpiresAt?: string;
  genderLock?: PassengerGender;
  channel?: 'app' | 'office_walk_in';
}

export interface MusafirTrip {
  id: string;
  providerId: string;
  providerOwnerUid?: string;
  provider: MusafirProvider;
  vehicleCategory: VehicleCategory;
  vehicleModelLabel: string;
  plateNumber: string;
  amenities: string[];
  bookingModel: BookingModel;
  originCityId: MusafirCityId;
  destinationCityId: MusafirCityId;
  stops: MusafirStop[];
  departureDate: string; // YYYY-MM-DD
  departureTime: string; // HH:mm
  estimatedArrivalTime: string; // HH:mm
  estimatedDurationLabel: string;
  currency: CurrencyCode;
  seatPrice: number;
  fullCharterPrice?: number;
  allowFullCharter: boolean;
  supportsParcels: boolean;
  parcelBasePrice?: number;
  parcelPerKgPrice?: number;
  maxParcelWeightKg?: number;
  totalSeats: number;
  seats: MusafirSeat[];
  fullCharterBookingId?: string;
  parcelCount: number;
  notes?: string;
  tripScope?: MusafirTripScope;
  publicationStatus?: TripPublicationStatus;
  requiredDocumentType?: RequiredDocumentType;
  archivedAt?: string;
  orphanedProvider?: boolean;
  orphanedAt?: string;
  commissionMode?: CommissionMode;
  commissionValue?: number;
  commissionCurrency?: CurrencyCode;
  paymentDeadlineMinutes?: number;
  dataSource?: 'cloud' | 'local' | 'sandbox';
  cloudSyncStatus?: 'synced' | 'pending' | 'failed';
  cloudSyncError?: string;
  updatedAt: string;
  version: number; // Optimistic concurrency counter for atomic seat updates
}

export type MusafirTripScope = 'domestic' | 'international';

export type TravelDocumentType = 'id_card' | 'passport';

export type TravelDocumentStatus =
  | 'pending_upload'
  | 'uploading'
  | 'uploaded'
  | 'failed';

export type TravelDocumentMimeType = 'image/webp' | 'image/jpeg';

/**
 * Strictly metadata-only travel document reference stored inside musafirBookings.
 * Never stores permanent base64 image payloads inside IndexedDB or Firestore.
 */
export interface MusafirTravelDocumentMeta {
  type: TravelDocumentType;
  fileKey: string;
  mimeType: TravelDocumentMimeType;
  status: TravelDocumentStatus;
  uploadedAt?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  storageProvider?: 'b2' | 'r2' | 'local_outbox';
  providerOwnerUid: string;
  uploaderUid: string;
  lastError?: string;
}

export interface MusafirProviderAuthSession {
  uid: string;
  email: string | null;
  phone: string | null;
  authMode: 'firebase_auth' | 'local_sandbox';
  providerId: string | null;
  signedInAt: string;
}

export interface MusafirPassengerInfo {
  fullName: string;
  phone: string;
  idOrPassportNumber?: string;
  gender: PassengerGender;
  boardingCityId: MusafirCityId;
  dropoffCityId: MusafirCityId;
}

export interface MusafirShipmentDetails {
  senderName: string;
  senderPhone: string;
  recipientName: string;
  recipientPhone: string;
  weightKg: number;
  description: string;
  codAmount: number;
  currency: CurrencyCode;
  boardingCityId: MusafirCityId;
  dropoffCityId: MusafirCityId;
}

export interface MusafirFinancials {
  subtotalAmount: number;
  currency: CurrencyCode;
  collectedBy: CollectedBy;
  commissionRate: number;
  commissionMode?: CommissionMode;
  commissionValue?: number;
  commissionAmount: number;
  netProviderAmount: number;
  settlementStatus: SettlementStatus;
}

export type PaymentMethod = 'cash' | 'transfer' | 'partial' | 'credit' | 'discount_waiver';

export type BookingPaymentMode = 'full' | 'partial' | 'credit';

export type LedgerEntryType =
  | 'booking_charge'
  | 'payment_receipt'
  | 'booking_reversal'
  | 'refund'
  | 'no_show_fee'
  | 'manual_debit'
  | 'manual_credit'
  | 'discount_waiver'
  | 'operational_expense'
  | 'platform_settlement';

export type ExpenseCategory =
  | 'fuel'
  | 'maintenance'
  | 'driver_allowance'
  | 'station_fees'
  | 'office_supplies'
  | 'other';

export type CustomerLedgerStatus = 'settled' | 'owes' | 'credit_balance' | 'overdue';

export type LedgerSyncState = 'synced' | 'pending' | 'failed';

export interface MusafirLedgerEntry {
  id: string;
  idempotencyKey: string;
  providerId: string;
  providerOwnerUid: string;
  tripId?: string;
  bookingId?: string;
  bookingRef?: string;
  customerPhone: string;
  customerName: string;
  entryType: LedgerEntryType;
  paymentMethod?: PaymentMethod;
  transferRef?: string;
  transferProvider?: string;
  expenseCategory?: ExpenseCategory;
  currency: CurrencyCode;
  debitAmount: number;
  creditAmount: number;
  description: string;
  entryDate: string;
  dueDate?: string;
  reversalOfEntryId?: string;
  settlementLockStatus?: 'open' | 'settled' | 'locked';
  lockedAt?: string;
  lockedByUid?: string;
  createdByUid: string;
  createdByLabel: string;
  syncState: LedgerSyncState;
  lastSyncError?: string;
  createdAt: string;
}

export type InquiryTemplateId =
  | 'seat_availability'
  | 'parcel_pricing'
  | 'boarding_point'
  | 'departure_confirmation';

export type InquirySyncState = 'synced' | 'pending' | 'failed';

export type RequiredDocumentType = 'none' | 'id_card' | 'passport' | 'both';

export const REQUIRED_DOCUMENT_TYPE_LABELS: Record<RequiredDocumentType, string> = {
  none: 'بدون اشتراط مستند إضافي',
  id_card: 'صورة البطاقة الشخصية',
  passport: 'صورة جواز السفر',
  both: 'صورة الجواز والبطاقة الشخصية معاً',
};

export interface MusafirInquiryThread {
  id: string;
  tripId: string;
  providerId: string;
  providerOwnerUid: string;
  providerName: string;
  providerPhoneMasked?: string;
  routeSummary: string;
  departureDate: string;
  departureTime: string;
  customerUid: string;
  customerName: string;
  customerPhoneMasked?: string;
  unreadByProviderCount: number;
  unreadByCustomerCount: number;
  lastMessageText: string;
  lastMessageSenderRole: 'customer' | 'provider';
  lastMessageAt: string;
  requiredDocumentType?: RequiredDocumentType;
  convertedBookingId?: string;
  convertedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MusafirInquiryMessage {
  id: string;
  messageId: string;
  threadId: string;
  tripId: string;
  providerId: string;
  providerOwnerUid: string;
  senderUid: string;
  senderRole: 'customer' | 'provider';
  senderLabel: string;
  templateId?: InquiryTemplateId;
  requiredDocumentType?: RequiredDocumentType;
  text: string;
  readByProvider: boolean;
  readByCustomer: boolean;
  syncState: InquirySyncState;
  lastSyncError?: string;
  createdAt: string;
}

export interface MusafirBooking {
  id: string;
  referenceCode: string;
  tripId: string;
  providerId: string;
  providerName: string;
  kind: BookingKind;
  customerType: CustomerType;
  channel: 'app' | 'office_walk_in';
  bookedByUserId: string;
  bookedByLabel: string;
  seatNumbers: string[]; // Empty when kind === 'parcel'
  passenger?: MusafirPassengerInfo; // Required for seat / full_vehicle
  shipment?: MusafirShipmentDetails; // Required for parcel
  offeredNegotiationAmount?: number;
  financials: MusafirFinancials;
  status: BookingStatus;
  routeSummary: string;
  departureDate: string;
  departureTime: string;
  vehicleLabel: string;
  createdAt: string;
  syncState: 'local_only' | 'pending_sync' | 'synced' | 'conflict';
  lastSyncError?: string;
  providerOwnerUid?: string;
  documents?: Partial<Record<TravelDocumentType, MusafirTravelDocumentMeta>>;
  rejectionReason?: string;
  transferredToTripId?: string;
  departedAt?: string;
  paymentMode?: BookingPaymentMode;
  paymentMethod?: PaymentMethod;
  initialPaidAmount?: number;
  transferRef?: string;
  transferProvider?: string;
  paymentDueDate?: string;
  noShowAt?: string;
  noShowRefundAmount?: number;
  inquiryThreadId?: string;
  requiredDocumentType?: RequiredDocumentType;
  normalizedPhone?: string;
  paymentStatus?: BookingPaymentStatus;
  paymentDeadlineMinutes?: number;
  paymentDeadlineAt?: string;
  transferReference?: string;
  transferReceipt?: MusafirTravelDocumentMeta;
  transferSubmittedAt?: string;
  paymentConfirmedAt?: string;
  paymentConfirmedBy?: string;
  banksSnapshot?: MusafirBankAccount[];
  cancelledReason?: string;
  isArchived?: boolean;
  archivedAt?: string;
  archivedBy?: string;
  orphanedProvider?: boolean;
  providerLifecycleStatus?: 'active' | 'orphaned_provider';
  orphanedAt?: string;
  orphanedReason?: string;
}

export interface MusafirManifest {
  tripId: string;
  routeSummary: string;
  departureDate: string;
  departureTime: string;
  vehicleLabel: string;
  plateNumber: string;
  providerName: string;
  providerPhone: string;
  verificationStatus: VerificationStatus;
  updatedAt: string;
  totalSeats: number;
  seatsTotal: number;
  availableSeats: number;
  occupiedSeats: number;
  isFullCharter: boolean;
  stopsSummary: string[];
  passengers: Array<{
    bookingId: string;
    referenceCode: string;
    seatNumbers: string[];
    fullName: string;
    phone: string;
    gender: PassengerGender;
    idOrPassportNumber?: string;
    customerType: CustomerType;
    channel: 'app' | 'office_walk_in';
    boardingLabel: string;
    dropoffLabel: string;
    kind: 'seat' | 'full_vehicle';
  }>;
  shipments: Array<{
    bookingId: string;
    referenceCode: string;
    senderName: string;
    senderPhone: string;
    recipientName: string;
    recipientPhone: string;
    weightKg: number;
    description: string;
    codAmount: number;
    currency: CurrencyCode;
    dropoffLabel: string;
  }>;
  financialTotals: Array<{
    currency: CurrencyCode;
    subtotal: number;
    commission: number;
    collectedByBreakdown: Partial<Record<CollectedBy, number>>;
  }>;
}

export type AuditLogAction =
  | 'booking_created'
  | 'booking_cancelled'
  | 'booking_archived'
  | 'booking_deleted'
  | 'booking_seats_updated'
  | 'booking_accepted'
  | 'booking_rejected'
  | 'booking_transferred'
  | 'trip_departed'
  | 'full_charter_locked'
  | 'full_charter_unlocked'
  | 'parcel_registered'
  | 'parcel_cancelled'
  | 'settlement_updated'
  | 'provider_created'
  | 'provider_updated'
  | 'provider_status_changed'
  | 'provider_deleted'
  | 'provider_orphaned_records'
  | 'orphaned_records_cleaned'
  | 'provider_delete_denied'
  | 'provider_create_denied'
  | 'provider_linked'
  | 'provider_link_pending'
  | 'provider_link_failed'
  | 'demo_seed_denied'
  | 'document_uploaded'
  | 'document_upload_queued'
  | 'document_upload_failed'
  | 'document_viewed'
  | 'document_view_denied'
  | 'trip_created'
  | 'trip_updated'
  | 'trip_publication_changed'
  | 'trip_archived'
  | 'trip_deleted'
  | 'trip_delete_blocked'
  | 'commission_edit_denied'
  | 'trip_cloud_sync_failed'
  | 'trip_owner_mismatch'
  | 'ledger_entry_created'
  | 'ledger_receipt_recorded'
  | 'ledger_expense_recorded'
  | 'ledger_reversal_created'
  | 'ledger_action_denied'
  | 'ledger_cloud_sync_failed'
  | 'ledger_period_locked'
  | 'booking_no_show'
  | 'inquiry_message_sent'
  | 'inquiry_reply_sent'
  | 'inquiry_access_denied'
  | 'inquiry_cloud_sync_failed'
  | 'inquiry_owner_mismatch'
  | 'payment_transfer_submitted'
  | 'payment_transfer_confirmed'
  | 'booking_cancelled_payment_timeout'
  | 'provider_bank_updated'
  | 'sync_conflict'
  | 'sync_succeeded'
  | 'demo_reset';

export interface MusafirAuditLogEntry {
  id: string;
  tripId?: string;
  bookingId?: string;
  action: AuditLogAction;
  actorId: string;
  actorLabel: string;
  summary: string;
  metadata?: {
    seatNumbers?: string[];
    restoredSeatsCount?: number;
    seatsTotal?: number;
    preservedParcelsCount?: number;
    previousStatus?: SettlementStatus;
    nextStatus?: SettlementStatus;
    currency?: CurrencyCode;
    amount?: number;
    conflictCode?: string;
  };
  createdAt: string;
}

export type OutboxOperationType =
  | 'create_trip'
  | 'update_trip'
  | 'toggle_trip_publication'
  | 'archive_trip'
  | 'delete_trip'
  | 'create_booking'
  | 'cancel_booking'
  | 'delete_booking'
  | 'update_booking_seats'
  | 'update_settlement'
  | 'upload_document'
  | 'sync_ledger_entry'
  | 'send_inquiry_message';

export type OutboxStatus =
  | 'pending'
  | 'syncing'
  | 'synced'
  | 'conflict'
  | 'failed';

export interface MusafirOutboxItem {
  opId: string;
  idempotencyKey: string;
  type: OutboxOperationType;
  tripId: string;
  bookingId: string;
  expectedTripVersion: number;
  channel: 'app' | 'office_walk_in';
  seatNumbers: string[];
  bookingKind?: BookingKind;
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  conflictCode?:
    | 'CAPACITY_CONFLICT'
    | 'VERSION_CONFLICT'
    | 'PERMISSION_DENIED'
    | 'OWNER_UID_MISMATCH'
    | 'DUPLICATE_PHONE_BOOKING';
  conflictingSeats?: string[];
  lastError?: string;
}

export interface MusafirSyncSummary {
  processed: number;
  synced: number;
  conflicts: number;
  deferred: number;
  offline: boolean;
  permissionLimited: boolean;
  messages: string[];
}

export interface MusafirAtomicBookingInput {
  tripId: string;
  kind: BookingKind;
  customerType: CustomerType;
  channel?: 'app' | 'office_walk_in';
  bookedByUserId: string;
  bookedByLabel: string;
  seatNumbers?: string[];
  passenger?: MusafirPassengerInfo;
  shipment?: MusafirShipmentDetails;
  offeredNegotiationAmount?: number;
  collectedByOverride?: CollectedBy;
  expectedVersion?: number;
  travelDocuments?: Partial<Record<TravelDocumentType, MusafirTravelDocumentMeta>>;
  paymentMode?: BookingPaymentMode;
  paymentMethod?: PaymentMethod;
  initialPaidAmount?: number;
  transferRef?: string;
  transferProvider?: string;
  paymentDueDate?: string;
  inquiryThreadId?: string;
  requiredDocumentType?: RequiredDocumentType;
  providedDocumentTypes?: TravelDocumentType[];
  tripSnapshot?: MusafirTrip;
}

export type MusafirAtomicBookingResult =
  | {
      ok: true;
      booking: MusafirBooking;
      updatedTrip: MusafirTrip;
      manifest: MusafirManifest;
    }
  | {
      ok: false;
      code:
        | 'TRIP_NOT_FOUND'
        | 'SEAT_CONFLICT'
        | 'FULL_CHARTER_UNAVAILABLE'
        | 'FULL_CHARTER_ALREADY_BOOKED'
        | 'PARCEL_NOT_SUPPORTED'
        | 'VALIDATION_ERROR'
        | 'VERSION_CONFLICT'
        | 'DUPLICATE_PHONE_BOOKING';
      message: string;
      conflictingSeats?: string[];
      existingBookingRef?: string;
    };

export const PROVIDER_TYPE_LABELS: Record<ProviderType, string> = {
  agency: 'مكتب سفريات',
  personal_bus: 'باص شخصي',
  private_car: 'مركبة خاصة',
  hybrid_fleet: 'أسطول هجين (مكتب + خاص)',
};

export const VEHICLE_CATEGORY_LABELS: Record<VehicleCategory, string> = {
  sedan: 'سيدان خاصة',
  suv_4wd: 'دفع رباعي (SUV)',
  van_hiace: 'فان هايس (عائلي)',
  minibus_coaster: 'ميني باص كوستر',
  coach_bus: 'باص سفريات VIP',
};

export const BOOKING_MODEL_LABELS: Record<BookingModel, string> = {
  seat_fixed: 'مقعد بسعر ثابت',
  seat_negotiable: 'مقعد قابل للتفاوض',
  full_vehicle_fixed: 'تأجير مركبة كاملة (ثابت)',
  full_vehicle_negotiable: 'تأجير مركبة كاملة (تفاوض)',
  parcel_plus_seat: 'مقاعد + شحن طرود',
};

export const CUSTOMER_TYPE_LABELS: Record<CustomerType, string> = {
  app_user: 'مستخدم مسجّل',
  guest_visitor: 'زائر / راكب آخر',
  walk_in: 'حجز شباك / مكتب',
  corporate_client: 'عميل شركة / جهة',
};

export const VERIFICATION_STATUS_LABELS: Record<VerificationStatus, string> = {
  draft: 'مسودة',
  pending_docs: 'بانتظار المستندات',
  under_review: 'قيد المراجعة',
  verified: 'موثّق ومعتمد',
  suspended: 'موقوف مؤقتاً',
  expired_docs: 'وثائق منتهية',
};

export const COLLECTED_BY_LABELS: Record<CollectedBy, string> = {
  platform: 'عبر المنصة',
  office: 'عبر مكتب السفريات',
  driver: 'مباشرة مع السائق',
};

export const SETTLEMENT_STATUS_LABELS: Record<SettlementStatus, string> = {
  unsettled: 'غير مسوّاة',
  settled: 'تمت التسوية',
  disputed: 'محل خلاف / مراجعة',
};

export const AUDIT_ACTION_LABELS: Record<AuditLogAction, string> = {
  booking_created: 'إنشاء حجز مقعد',
  booking_cancelled: 'إلغاء حجز مقعد',
  booking_archived: 'أرشفة حجز مقعد',
  booking_deleted: 'حذف حجز مقعد',
  booking_seats_updated: 'تعديل مقاعد حجز قائم',
  booking_accepted: 'قبول طلب حجز',
  booking_rejected: 'رفض طلب حجز',
  booking_transferred: 'تحويل حجز إلى رحلة أخرى',
  trip_departed: 'تأكيد انطلاق الرحلة',
  full_charter_locked: 'قفل مركبة كاملة',
  full_charter_unlocked: 'فك قفل مركبة كاملة',
  parcel_registered: 'تسجيل طرد مستقل',
  parcel_cancelled: 'إلغاء طرد',
  settlement_updated: 'تحديث التسوية المالية',
  provider_created: 'إضافة مزوّد جديد',
  provider_updated: 'تحديث بيانات مزوّد',
  provider_status_changed: 'تغيير حالة تفعيل مزوّد',
  provider_deleted: 'حذف مزوّد (بصلاحية المسؤول)',
  provider_orphaned_records: 'فصل/أرشفة سجلات مكتب محذوف (orphaned_provider)',
  orphaned_records_cleaned: 'تنظيف السجلات اليتيمة وعناصر Outbox',
  provider_delete_denied: 'محاولة حذف مزوّد مرفوضة',
  provider_create_denied: 'محاولة إضافة مزوّد مرفوضة',
  provider_linked: 'اكتمال ربط حساب مزوّد فعلي',
  provider_link_pending: 'حفظ مزوّد بحالة بانتظار الربط (مقفل)',
  provider_link_failed: 'تعذّر ربط أو تفعيل حساب مزوّد',
  demo_seed_denied: 'محاولة تحميل بيانات تجريبية مرفوضة',
  document_uploaded: 'رفع وثيقة مسافر إلى التخزين الخاص',
  document_upload_queued: 'حفظ وثيقة مسافر مؤقتاً في Outbox',
  document_upload_failed: 'تعذّر رفع وثيقة مسافر',
  document_viewed: 'معاينة آمنة لوثيقة مسافر',
  document_view_denied: 'محاولة معاينة وثيقة غير مصرّح بها',
  trip_created: 'إنشاء رحلة جديدة',
  trip_updated: 'تعديل بيانات رحلة',
  trip_publication_changed: 'تغيير حالة نشر رحلة للركاب',
  trip_archived: 'أرشفة / إلغاء رحلة',
  trip_deleted: 'حذف رحلة بلا حجوزات',
  trip_delete_blocked: 'منع حذف رحلة لوجود حجوزات نشطة',
  commission_edit_denied: 'رفض تعديل العمولة أو التسوية من غير المسؤول',
  trip_cloud_sync_failed: 'فشل رفع الرحلة إلى السحابة',
  trip_owner_mismatch: 'عدم تطابق معرّف المكتب المربوط (providerOwnerUid)',
  ledger_entry_created: 'إنشاء قيد في دفتر الحسابات',
  ledger_receipt_recorded: 'تسجيل سند قبض / دفعة عميل',
  ledger_expense_recorded: 'تسجيل مصروف تشغيلي للمزوّد',
  ledger_reversal_created: 'قيد عكسي / استرجاع محاسبي',
  ledger_action_denied: 'رفض عملية مالية غير مصرّح بها',
  ledger_cloud_sync_failed: 'تعذّر رفع قيد محاسبي إلى السحابة',
  ledger_period_locked: 'قفل فترة مالية وتسوية مرحّلة',
  booking_no_show: 'تسجيل عدم حضور الراكب (No-Show)',
  inquiry_message_sent: 'إرسال استفسار عميل للرحلة',
  inquiry_reply_sent: 'رد مزوّد على استفسار عميل',
  inquiry_access_denied: 'رفض وصول غير مصرّح به للاستفسارات',
  inquiry_cloud_sync_failed: 'تعذّر مزامنة رسالة استفسار مع السحابة',
  inquiry_owner_mismatch: 'عدم تطابق معرّف المكتب (providerOwnerUid) في الاستفسار',
  payment_transfer_submitted: 'إرسال بيانات التحويل المالي من الراكب',
  payment_transfer_confirmed: 'تأكيد استلام التحويل المالي والحجز',
  booking_cancelled_payment_timeout: 'إلغاء تلقائي لانتهاء مهلة التحويل المالي',
  provider_bank_updated: 'تحديث الحسابات البنكية ومهلة الدفع للمكتب',
  sync_conflict: 'تعارض سعة أثناء المزامنة',
  sync_succeeded: 'اكتمال مزامنة سحابية',
  demo_reset: 'إعادة ضبط البيانات التجريبية',
};

export const TRIP_PUBLICATION_STATUS_LABELS: Record<TripPublicationStatus, string> = {
  draft: 'مسودة',
  published: 'منشورة للركاب',
  paused: 'موقوفة النشر',
  archived: 'مؤرشفة / ملغاة',
};

export const COMMISSION_MODE_LABELS: Record<CommissionMode, string> = {
  percentage: 'نسبة مئوية (%)',
  fixed_per_seat: 'مبلغ ثابت لكل مقعد',
};

export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  confirmed: 'مؤكد',
  pending_negotiation: 'بانتظار القبول / تفاوض',
  awaiting_payment: 'تم الحجز مبدئياً — بانتظار التحويل المالي',
  held: 'معلق مؤقتاً',
  departed: 'تم الانطلاق',
  transferred: 'محوّل لرحلة أخرى',
  no_show: 'لم يحضر (No-Show)',
  rejected: 'مرفوض',
  cancelled: 'ملغي',
  cancelled_payment_timeout: 'ملغي تلقائياً لانتهاء مهلة الدفع',
};

export const BOOKING_PAYMENT_STATUS_LABELS: Record<BookingPaymentStatus, string> = {
  unpaid: 'غير مدفوع',
  awaiting_payment: 'بانتظار التحويل',
  submitted: 'تم إرسال الحوالة (بانتظار تأكيد المكتب)',
  confirmed: 'تم تأكيد التحويل المالي',
  timed_out: 'انتهت مهلة التحويل',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'نقداً',
  transfer: 'حوالة مالية',
  partial: 'دفع جزئي',
  credit: 'آجل (على الحساب)',
  discount_waiver: 'خصم / إعفاء',
};

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  fuel: 'وقود وديزل',
  maintenance: 'صيانة وزيوت',
  driver_allowance: 'مصروف / عهدة سائق',
  station_fees: 'رسوم فرزة / مكتب',
  office_supplies: 'مستلزمات مكتبية',
  other: 'مصروف تشغيلي آخر',
};

export const LEDGER_ENTRY_TYPE_LABELS: Record<LedgerEntryType, string> = {
  booking_charge: 'قيمة حجز / شحنة',
  payment_receipt: 'سند قبض / سداد',
  booking_reversal: 'قيد عكسي لإلغاء/رفض',
  refund: 'استرجاع مبلغ للعميل',
  no_show_fee: 'رسوم / تسوية عدم حضور',
  manual_debit: 'قيد مدين يدوي (عليه)',
  manual_credit: 'قيد دائن يدوي (له)',
  discount_waiver: 'خصم / إعفاء معتمد',
  operational_expense: 'مصروف تشغيلي',
  platform_settlement: 'تسوية عمولة المنصة',
};

export const CUSTOMER_LEDGER_STATUS_LABELS: Record<CustomerLedgerStatus, string> = {
  settled: 'مسدّد بالكامل',
  owes: 'عليه رصيد (آجل)',
  credit_balance: 'له رصيد (دائن)',
  overdue: 'متأخر السداد',
};

export const OUTBOX_STATUS_LABELS: Record<OutboxStatus, string> = {
  pending: 'بانتظار المزامنة',
  syncing: 'جارٍ الإرسال',
  synced: 'متزامن',
  conflict: 'تعارض سعة (CAPACITY_CONFLICT)',
  failed: 'فشل مؤقت',
};

export const GENDER_LABELS: Record<PassengerGender, string> = {
  male: 'ذكر',
  female: 'أنثى',
  family: 'عائلة',
  unspecified: 'غير محدد',
};

export const CURRENCY_LABELS: Record<CurrencyCode, string> = {
  YER: 'ر.ي',
  SAR: 'ر.س',
  USD: '$',
};

export const TRAVEL_DOCUMENT_LABELS: Record<TravelDocumentType, string> = {
  id_card: 'صورة البطاقة الشخصية',
  passport: 'صورة الجواز',
};

export const TRAVEL_DOCUMENT_STATUS_LABELS: Record<TravelDocumentStatus, string> = {
  pending_upload: 'بانتظار الرفع (Outbox)',
  uploading: 'جارٍ الرفع',
  uploaded: 'مرفقة بأمان',
  failed: 'فشل الرفع مؤقتاً',
};

export const INQUIRY_TEMPLATE_LABELS: Record<InquiryTemplateId, string> = {
  seat_availability: 'توفر المقاعد',
  parcel_pricing: 'سعر/وزن الطرد',
  boarding_point: 'نقطة الصعود',
  departure_confirmation: 'تأكيد الموعد',
};

