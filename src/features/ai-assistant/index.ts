export type {
  AdminScopedContext,
  AssistantChannel,
  AssistantIntentId,
  AssistantMessage,
  AssistantScopeRole,
  AssistantSessionState,
  AssistantSlotState,
  AssistantTurnOutput,
  DriverAssignedRequestSummary,
  DriverScopedContext,
  PassengerPublishedPricingSummary,
  PassengerRequestSummary,
  PassengerScopedContext,
  PassengerTripSummary,
  PassengerZoneAvailability,
  PendingConfirmationAction,
  PendingMutationType,
  RawAssistantContextInput,
  ScopedAssistantContext,
} from './types';

export {
  assembleScopedContext,
  loadScopedContextSafely,
  resolveAssistantScopeRole,
} from './rbacContextAssembler';

export {
  normalizeAssistantInput,
  processAssistantTurn,
} from './intentPipeline';

export {
  createSpeechRecognitionSession,
  isSttSupported,
  isTtsSupported,
  speakArabicText,
  stopArabicSpeech,
  stripForSpeech,
  type SpeechSessionController,
  type SpeechSessionOptions,
} from './speechUtils';

export {
  MultimodalAssistantWidget,
  type MultimodalAssistantWidgetProps,
} from './MultimodalAssistantWidget';
