import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level.ts";
import { RECOMMENDED_DATA_SYNC_LEVEL } from "@repo/api/src/types/data-sync-level.ts";
import type { DesktopBootstrapOrganizationRequest } from "@repo/api/src/types/desktop-bootstrap.ts";
import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity.ts";
import type { OnboardingAccountOutcome } from "@repo/api/src/types/onboarding-analytics.ts";
import type { BinaryPaths } from "./cli-binary-tools.js";

export const DEFAULT_GATEWAY_PORT = 19_432;
export const FALLBACK_GATEWAY_PORTS = [19_433, 19_434, 19_435] as const;
export const PORT_PROBE_ORDER = [
  DEFAULT_GATEWAY_PORT,
  ...FALLBACK_GATEWAY_PORTS,
] as const;
export const GATEWAY_PROTOCOL_VERSION = "0.1.0";

export const AGENT_MONITOR_PORT = 4820;

export const AgentMonitorHooksWarningCode = {
  CodexOtelConflict: "codex_otel_conflict",
  CodexOtelReceiverUnavailable: "codex_otel_receiver_unavailable",
  CodexOtelWriteFailed: "codex_otel_write_failed",
  CodexOtelUninstallFailed: "codex_otel_uninstall_failed",
  CodexOtelUninstallSkipped: "codex_otel_uninstall_skipped",
} as const;
export type AgentMonitorHooksWarningCode =
  (typeof AgentMonitorHooksWarningCode)[keyof typeof AgentMonitorHooksWarningCode];

export type AgentMonitorHooksWarning = {
  code: AgentMonitorHooksWarningCode;
  path: string;
  message: string;
};

export type AgentMonitorHooksResult = {
  ok: boolean;
  enabled: boolean;
  error?: string;
  warnings?: AgentMonitorHooksWarning[];
};

export type SaveConfigPayload = {
  id?: string;
  name?: string;
  apiOrigin?: string;
  webAppOrigin?: string;
  apiKey?: string;
  sandboxBaseDirectory?: string;
};

const readEnvOverride = (name: string): string | undefined =>
  (
    globalThis as {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.[name];

export const DEFAULT_WEB_APP_ORIGIN =
  readEnvOverride("CL_WEB_APP_ORIGIN") ?? "https://app.closedloop.ai";
export const ADDITIONAL_TRUSTED_WEB_APP_ORIGINS: readonly string[] = [
  "https://app.stage.example",
];
export const DEFAULT_AUTH_API_ORIGIN =
  readEnvOverride("CL_AUTH_API_ORIGIN") ?? "https://api.closedloop.ai";

export type CapabilityToolName = "claude" | "codex" | "git" | "gh" | "python3";

export type ComputeTargetCapabilities = {
  versions: Partial<Record<CapabilityToolName, string>>;
  commandSigning: false;
};

export const EMPTY_CAPABILITIES: ComputeTargetCapabilities = {
  versions: {},
  commandSigning: false,
};

export type HealthResponse = {
  status: "ok";
  machineName: string;
  capabilities: ComputeTargetCapabilities;
  version: string;
  port: number;
  gatewayId?: string;
  onboardingCompleted?: boolean;
};

export const SyncObservabilityTier = {
  Full: "full",
  Metadata: "metadata",
  Local: "local",
} as const;

export type SyncObservabilityTier =
  (typeof SyncObservabilityTier)[keyof typeof SyncObservabilityTier];

export function syncTierAllowsSessionMetadata(
  tier: SyncObservabilityTier | null
): boolean {
  return tier === "full" || tier === "metadata";
}

export function syncTierAllowsTranscripts(
  tier: SyncObservabilityTier | null
): boolean {
  return tier === "full";
}

export type SavedConfig = {
  id: string;
  name: string;
  apiOrigin: string;
  webAppOrigin: string;
  apiKeySource?: "USER_CREATED" | "DESKTOP_MANAGED";
  gatewayId?: string;
  gatewayPublicKeyPem?: string;
  desktopSecurityUpgradeProtocolVersion?: 1;
  lastComputeTargetId?: string | null;
  lastComputeTargetEnvironmentKey?: string | null;
  desktopSecurityPromptDismissedAt?: string | null;
  pendingOnboardingAttemptId?: string | null;
  gatewayPort?: number | null;
  computeTarget?: string | null;
  sandboxBaseDirectory?: string;
};

export type ApiKeyProvenance = "USER_CREATED" | "DESKTOP_MANAGED";

export type ManagedKeyHintState = {
  provenance: ApiKeyProvenance | null;
  shouldShow: boolean;
};

export type DesktopSettings = {
  sandboxBaseDirectory: string;
  onboardingCompleted: boolean;
  onboardingPopupDismissedPermanent: boolean;
  dashboardWelcomeSeen: boolean;
  attributionEvidenceParsePolicyOrganizationId: string | null;
  attributionEvidenceResendEnqueued: boolean;
  inviteSpotlightAnsweredOrganizationIds: string[];
  agentCollaborationNetworkResidueCleared: boolean;
  cloudConnectionEnabled: boolean;
  planExtractionEnabled: boolean;
  agentCoachingTips: boolean;
  agentCoachingPacks: boolean;
  showRedactedSyncLevel: boolean;
  apiOrigin: string;
  webAppOrigin: string;
  verboseLogging: boolean;
  binaryPaths?: BinaryPaths;
  savedConfigs: SavedConfig[];
  activeConfigId: string | null;
  sessionCompletionNotifications: boolean;
  transcriptSyncEnabled: boolean;
  syncObservabilityTier: SyncObservabilityTier | null;
  syncConsentOrganizationId: string | null;
  sessionAnalysisAgreed: boolean;
  managedKeyHintDismissedAt: string | null;
  managedKeyHintLastSeenProvenance: "DESKTOP_MANAGED" | "USER_CREATED" | null;
  "db-ahead-banner": boolean;
  "sessions-branches-tab-titles": boolean;
  "boot-import-degraded-terminal": boolean;
  "session-detail-read-source": boolean;
  "tag-create-color": boolean;
  "agents-source-provenance-honesty": boolean;
  "branch-timeline-cost-fallback-marker": boolean;
  "branches-cohort-transparency": boolean;
  "session-metric-population-disclosure": boolean;
  "session-trace-evidence-disclosure": boolean;
  "agents-definition-empty-state-honesty": boolean;
  "agents-type-tab-overflow": boolean;
  "agents-card-attribute-labels": boolean;
  "agents-bounded-page-data": boolean;
  stoppedLaneReadiness: boolean;
  "opencode-withheld-diagnostics": boolean;
  "activity-coverage-diagnostics": boolean;
  "session-timeline-synthesized-cost": boolean;
  "branch-detail-metric-honesty": boolean;
  subscriptionSessionLimits: boolean;
  docsHelp: boolean;
  claudeCodeOtelCapture: boolean;
  collectClaudeEnabled: boolean;
  collectCursorEnabled: boolean;
  collectCopilotEnabled: boolean;
  collectGrokEnabled: boolean;
  localSessionAuthoredPrGate: boolean;
  threadViewershipSignal: boolean;
  labsNav: boolean;
  agentsNav: boolean;
  dataSyncLevel: DataSyncLevel | null;
};

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
  sandboxBaseDirectory: "",
  onboardingCompleted: false,
  onboardingPopupDismissedPermanent: false,
  dashboardWelcomeSeen: false,
  attributionEvidenceParsePolicyOrganizationId: null,
  attributionEvidenceResendEnqueued: false,
  inviteSpotlightAnsweredOrganizationIds: [],
  agentCollaborationNetworkResidueCleared: false,
  cloudConnectionEnabled: true,
  planExtractionEnabled: false,
  agentCoachingTips: false,
  agentCoachingPacks: false,
  showRedactedSyncLevel: false,
  apiOrigin: DEFAULT_AUTH_API_ORIGIN,
  webAppOrigin: DEFAULT_WEB_APP_ORIGIN,
  verboseLogging: false,
  binaryPaths: {},
  savedConfigs: [],
  activeConfigId: null,
  sessionCompletionNotifications: false,
  transcriptSyncEnabled: false,
  syncObservabilityTier: null,
  syncConsentOrganizationId: null,
  sessionAnalysisAgreed: false,
  managedKeyHintDismissedAt: null,
  managedKeyHintLastSeenProvenance: null,
  "db-ahead-banner": false,
  "sessions-branches-tab-titles": false,
  "boot-import-degraded-terminal": false,
  "session-detail-read-source": false,
  "tag-create-color": false,
  "agents-source-provenance-honesty": false,
  "branch-timeline-cost-fallback-marker": false,
  "branches-cohort-transparency": false,
  "session-metric-population-disclosure": false,
  "session-trace-evidence-disclosure": false,
  "agents-definition-empty-state-honesty": false,
  "agents-type-tab-overflow": false,
  "agents-card-attribute-labels": false,
  "agents-bounded-page-data": false,
  stoppedLaneReadiness: false,
  "opencode-withheld-diagnostics": false,
  "activity-coverage-diagnostics": false,
  "session-timeline-synthesized-cost": false,
  "branch-detail-metric-honesty": false,
  subscriptionSessionLimits: false,
  docsHelp: false,
  claudeCodeOtelCapture: false,
  collectClaudeEnabled: true,
  collectCursorEnabled: true,
  collectCopilotEnabled: true,
  collectGrokEnabled: true,
  localSessionAuthoredPrGate: false,
  threadViewershipSignal: false,
  labsNav: false,
  agentsNav: false,
  dataSyncLevel: RECOMMENDED_DATA_SYNC_LEVEL,
};

export const DesktopAuthStatus = {
  Loading: "loading",
  SignedOut: "signed_out",
  OpeningBrowser: "opening_browser",
  AwaitingRedirect: "awaiting_redirect",
  Exchanging: "exchanging",
  Authenticated: "authenticated",
  RefreshFailed: "refresh_failed",
} as const;
export type DesktopAuthStatus =
  (typeof DesktopAuthStatus)[keyof typeof DesktopAuthStatus];

export type DesktopAuthState = {
  status: DesktopAuthStatus;
  userId: string | null;
  organizationId: string | null;
  awaitingOrganization?: boolean;
  pendingUserId?: string;
  accountOutcome?: OnboardingAccountOutcome;
  pendingAccount?: DesktopIdentity;
  authGeneration?: number;
};

export type DesktopBootstrapOrganizationInput =
  DesktopBootstrapOrganizationRequest;

export type DesktopBootstrapOrganizationResult =
  | { ok: true }
  | { ok: false; error: string };

export type DesktopSignInOptions = {
  confirmAccount?: boolean;
};

export type DesktopBrowserSignInFailure =
  | "unavailable"
  | "already_in_progress"
  | "start_failed"
  | "open_failed"
  | "redirect_timeout"
  | "state_mismatch"
  | "expired"
  | "cancelled"
  | "declined"
  | "exchange_failed";

export type DesktopBrowserSignInResult =
  | { ok: true }
  | { ok: false; reason: DesktopBrowserSignInFailure };

export type DesktopExistingUserResolution = {
  kind: "none" | "prompt";
  dismissed: boolean;
};
