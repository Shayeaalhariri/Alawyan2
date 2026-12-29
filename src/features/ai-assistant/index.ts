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

export {
  AssistantCardsList,
  type AssistantCardsListProps,
} from './AssistantCards';

export {
  executeAssistantReadTool,
  type AssistantCard,
  type AssistantReadToolResult,
  type AssistantReadToolRuntime,
} from './readOnlyTools';

export {
  createAssistantLiveClient,
  fetchAssistantLiveStatus,
  isLiveAudioSupported,
  type AssistantContextHints,
  type AssistantLiveClientController,
  type AssistantLiveClientOptions,
  type AssistantLiveConnectionState,
  type AssistantLiveReadyEvent,
  type AssistantLiveStatusInfo,
  type AssistantToolCall,
  type AssistantToolResponseItem,
} from './liveClient';

export {
  buildPendingConfirmationFromTool,
  executeConfirmedAssistantAction,
  isProposalToolName,
  PROPOSAL_TOOL_NAMES,
  type ProposalBuildResult,
} from './confirmedActions';

export {
  AlaWaynAssistantEmblem,
  LiveVoiceStage,
  type AssistantVisualVoiceState,
  type LiveVoiceStageProps,
} from './LiveVoiceStage';

export {
  clearUserAssistantSession,
  loadUserAssistantSession,
  purgeOtherUserAssistantSessions,
  saveUserAssistantSession,
  type StoredAssistantSession,
} from './sessionStorage';
