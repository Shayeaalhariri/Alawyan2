import type {
  AdenArea,
  DriverAvailabilityStatus,
  DriverRecord,
  ModeratorRecord,
  PricingRule,
  TripRecord,
  TripRequestRecord,
  UserProfile,
  VehicleType,
} from '../../types';
import type { AssistantCard } from './readOnlyTools';

export type AssistantScopeRole = 'passenger' | 'driver' | 'admin';

export type AssistantChannel = 'text' | 'voice';

export type DataFreshnessStatus = 'sessionSummary' | 'localCache' | 'liveUnavailable';

export type ConversationFrameMode = 'single' | 'shared' | 'bus';

export interface ConversationFrame {
  origin?: { id: string; name: string };
  destination?: { id: string; name: string };
  mode?: ConversationFrameMode;
  passengersCount?: number;
  timeWindow?: string;
  lastTopicId?: string;
}

export interface PassengerZoneAvailability {
  areaId: string;
  areaName: string;
  availableCount: number;
  busyCount: number;
}

export interface PassengerPublishedPricingSummary {
  id: string;
  originAreaId: string;
  originAreaName: string;
  destinationAreaId: string;
  destinationAreaName: string;
  vehicleType: VehicleType | 'all';
  baseFareYer: number;
  perKmYer: number;
  minFareYer: number;
  maxFareYer: number;
  estimatedMinutes: number;
  notes: string;
}

export interface PassengerTripSummary {
  id: string;
  tripCode: string;
  status: TripRecord['status'];
  originAreaName: string;
  destinationAreaName: string;
  originLabel: string;
  destinationLabel: string;
  fareYer: number;
  distanceKm: number;
  vehicleType: VehicleType;
  plateNumber: string;
  driverCode: string;
  createdAtLabel: string;
}

export interface PassengerRequestSummary {
  id: string;
  status: TripRequestRecord['status'];
  originAreaName: string;
  destinationAreaName: string;
  originLabel: string;
  destinationLabel: string;
  estimatedFareYer: number;
  agreedFareYer: number;
  vehicleType: VehicleType;
}

/**
 * Strictly redacted passenger scope:
 * Contains NO private driver PII (no phone, whatsapp, address, email, UID, or KYC data).
 */
export interface PassengerScopedContext {
  role: 'passenger';
  ownerUid: string;
  isAuthenticated: boolean;
  isOnline: boolean;
  assembledAt: string;
  areas: { id: string; name: string }[];
  activeTrips: PassengerTripSummary[];
  pastTrips: PassengerTripSummary[];
  currentRequests: PassengerRequestSummary[];
  publishedPricing: PassengerPublishedPricingSummary[];
  zoneAvailability: {
    totalApprovedOnline: number;
    totalAvailable: number;
    totalBusy: number;
    byArea: PassengerZoneAvailability[];
  };
  availabilityFlags: {
    tripsLoaded: boolean;
    requestsLoaded: boolean;
    pricingLoaded: boolean;
    zonesLoaded: boolean;
  };
}

export interface DriverAssignedRequestSummary {
  id: string;
  status: TripRequestRecord['status'];
  originAreaName: string;
  destinationAreaName: string;
  originLabel: string;
  destinationLabel: string;
  passengersCount: number;
  estimatedFareYer: number;
  proposedFareYer: number;
  agreedFareYer: number;
  isAssignedToMe: boolean;
}

/**
 * Strictly scoped driver context:
 * Only the authenticated driver's own config, requests, trips, and summary.
 * Contains NO other drivers' profiles, earnings, or admin analytics.
 */
export interface DriverScopedContext {
  role: 'driver';
  ownerUid: string;
  driverId: string;
  driverCode: string;
  isAuthenticated: boolean;
  isOnline: boolean;
  assembledAt: string;
  areas: { id: string; name: string }[];
  approvalStatus: DriverRecord['approvalStatus'] | 'unavailable';
  availabilityStatus: DriverAvailabilityStatus | 'unavailable';
  is24Hours: boolean;
  availableFrom: string;
  availableTo: string;
  ownPricingConfig: {
    defaultPrice: number | null;
    priceUpdatedAt: string;
    publishedRules: PassengerPublishedPricingSummary[];
  };
  assignedRequests: DriverAssignedRequestSummary[];
  availableOpenRequests: DriverAssignedRequestSummary[];
  ownTripSummary: {
    activeTripsCount: number;
    completedTripsCount: number;
    cancelledTripsCount: number;
    totalRecordedFareYer: number;
    activeTrips: {
      id: string;
      tripCode: string;
      status: TripRecord['status'];
      originLabel: string;
      destinationLabel: string;
      fareYer: number;
    }[];
  };
  availabilityFlags: {
    driverLoaded: boolean;
    requestsLoaded: boolean;
    tripsLoaded: boolean;
    pricingLoaded: boolean;
  };
}

/**
 * Strictly scoped admin/authorized-moderator context:
 * Operational aggregates and dispatch summaries permitted by the active session only.
 */
export interface AdminScopedContext {
  role: 'admin';
  ownerUid: string;
  actorRole: 'super_admin' | 'moderator';
  authorizedPermissions: string[];
  isAuthenticated: boolean;
  isOnline: boolean;
  assembledAt: string;
  areas: { id: string; name: string }[];
  operationalStats: {
    totalDriversCount: number | null;
    approvedDriversCount: number | null;
    availableDriversCount: number | null;
    pendingDriverApplicationsCount: number | null;
    activeTripsCount: number | null;
    completedTripsCount: number | null;
    openRequestsCount: number | null;
    totalUsersCount: number | null;
  };
  dispatchSummary: {
    pendingRequests: {
      id: string;
      status: TripRequestRecord['status'];
      originAreaName: string;
      destinationAreaName: string;
      vehicleType: VehicleType;
    }[];
  };
  availabilityFlags: {
    driversLoaded: boolean;
    tripsLoaded: boolean;
    requestsLoaded: boolean;
    usersLoaded: boolean;
  };
}

export type ScopedAssistantContext =
  | PassengerScopedContext
  | DriverScopedContext
  | AdminScopedContext;

export interface RawAssistantContextInput {
  currentUser: UserProfile | null;
  moderatorRecord?: ModeratorRecord | null;
  myDriverRecord?: DriverRecord | null;
  isOnline: boolean;
  areas?: AdenArea[];
  pricingRules?: PricingRule[];
  trips?: TripRecord[];
  tripRequests?: TripRequestRecord[];
  drivers?: DriverRecord[];
  totalUsersCount?: number | null;
  flags?: {
    tripsLoaded?: boolean;
    requestsLoaded?: boolean;
    pricingLoaded?: boolean;
    zonesLoaded?: boolean;
    driversLoaded?: boolean;
    usersLoaded?: boolean;
  };
}

export type AssistantIntentId =
  | 'greeting'
  | 'help'
  | 'fare_estimate'
  | 'zone_availability'
  | 'my_trips'
  | 'my_requests'
  | 'driver_earnings'
  | 'driver_availability_info'
  | 'driver_pricing_info'
  | 'admin_operational_stats'
  | 'admin_dispatch_summary'
  | 'mutate_book_trip'
  | 'mutate_cancel_trip'
  | 'mutate_toggle_availability'
  | 'mutate_update_driver_price'
  | 'mutate_accept_request'
  | 'mutate_admin_dispatch'
  | 'cross_role_denied'
  | 'clear_history'
  | 'unknown_or_unavailable';

export interface AssistantSlotState {
  originAreaId?: string;
  originAreaName?: string;
  destinationAreaId?: string;
  destinationAreaName?: string;
  vehicleType?: VehicleType;
  targetTripId?: string;
  targetRequestId?: string;
  targetAvailability?: DriverAvailabilityStatus;
  targetPriceYer?: number;
  lastIntent?: AssistantIntentId;
  lastTopicId?: string;
  frame?: ConversationFrame;
  awaitingSlot?: 'origin' | 'destination' | 'price' | 'availability' | 'trip_id' | 'request_id';
}

export type PendingMutationType =
  | 'book_trip'
  | 'cancel_trip'
  | 'toggle_availability'
  | 'update_driver_price'
  | 'accept_request'
  | 'admin_dispatch'
  | 'create_trip_request'
  | 'cancel_trip_request'
  | 'book_shared_seat'
  | 'cancel_shared_booking'
  | 'create_complaint'
  | 'driver_toggle_availability'
  | 'driver_update_default_price'
  | 'driver_accept_request'
  | 'driver_reject_request'
  | 'mark_notifications_read';

export interface PendingConfirmationAction {
  id: string;
  type: PendingMutationType;
  title: string;
  summary: string;
  roleScope: AssistantScopeRole;
  payload: Record<string, unknown>;
}

export interface AssistantMessage {
  id: string;
  sender: 'user' | 'assistant';
  channel: AssistantChannel;
  text: string;
  title?: string;
  bullets?: string[];
  cards?: AssistantCard[];
  clarifyingQuestion?: string;
  groundedSourceNote?: string;
  freshness?: DataFreshnessStatus;
  pendingConfirmation?: PendingConfirmationAction;
  confirmationStatus?: 'pending' | 'confirmed' | 'cancelled' | 'failed';
  createdAt: string;
}

export interface AssistantSessionState {
  sessionId: string;
  roleScope: AssistantScopeRole;
  messages: AssistantMessage[];
  slots: AssistantSlotState;
  lastError: string | null;
}

export interface AssistantTurnOutput {
  intent: AssistantIntentId;
  replyText: string;
  title?: string;
  bullets?: string[];
  cards?: AssistantCard[];
  clarifyingQuestion?: string;
  groundedSourceNote?: string;
  freshness?: DataFreshnessStatus;
  nextSlots: AssistantSlotState;
  pendingConfirmation?: PendingConfirmationAction;
}
