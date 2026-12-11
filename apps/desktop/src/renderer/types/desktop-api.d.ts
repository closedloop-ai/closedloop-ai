import type {
  AgentsInsightsResponse,
  DeliveryInsightsResponse,
  InsightsPeriod,
  InsightsSection,
  UtilizationInsightsResponse,
} from "@closedloop-ai/loops-api/insights";
import type {
  AgentComponentDetail,
  AgentComponentFrequency,
  AgentComponentListResponse,
  AgentComponentQueryFilters,
  ComponentModelTrendResponse,
  SkillLoadedResponse,
  SubagentFrequencyResponse,
} from "@repo/api/src/types/agent-component";
import type {
  AgentComponentInvocationSessionTreePage,
  AgentComponentInvocationSessionTreeRequest,
} from "@repo/api/src/types/agent-component-invocation-session-tree";
import type { AgentComponentVersionUsageResponse } from "@repo/api/src/types/agent-component-version-usage";
import type {
  AgentSessionAnalytics,
  AgentSessionDetail,
  AgentSessionListResponse,
  AgentSessionsPageData,
  AgentSessionUsageSummary,
} from "@repo/api/src/types/agent-session";
import type {
  AgentSessionEventsPage,
  AgentSessionEventsPageRequest,
} from "@repo/api/src/types/agent-session-events-page";
import type {
  BranchAnalytics,
  BranchListResponse,
  BranchPageDetail,
} from "@repo/api/src/types/branch";
import type { BranchUsageSummary } from "@repo/api/src/types/branch-usage";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import type {
  DesktopSignInFraming,
  DesktopSignInMethod,
} from "@repo/api/src/types/desktop-authorize-url";
import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity";
import type { GitHubIntegrationStatus } from "@repo/api/src/types/github";
import type {
  AgentComponentPageDataRequest,
  AgentComponentPageDataResult,
} from "@repo/api/src/utils/agent-component-page-data";
import type {
  AgentComponentInstallInspectResult,
  AgentComponentInstallRevision,
  AgentComponentInstallWriteRequest,
  AgentComponentInstallWriteResult,
} from "../../shared/agent-component-install-contract";
import type {
  AgentHierarchyNode,
  AgentRow,
  AnalyticsData,
  DashboardCoreFeatures,
  DashboardListWindow,
  DashboardPlanSummary,
  DashboardPullRequestSummary,
  DashboardSkillSummary,
  DashboardSubAgentSummary,
  DashboardSummary,
  DashboardToolSummary,
  EventCountByType,
  EventRow,
  EventWithSession,
  KanbanPages,
  PrRecord,
  PrSessionGroup,
  PrStats,
  SessionPage,
  SessionPageRequest,
  SessionRow,
  SessionWithAgents,
  SkillInvocation,
  SkillWithInvocations,
  TokenAnalytics,
  WorkflowQueryData,
} from "../../shared/agent-db-contract";
import type {
  CloudApiFetchRequest,
  CloudApiFetchResult,
} from "../../shared/cloud-api-fetch-contract";
import type {
  CoachingHarnessResult,
  CoachingPackInfo,
} from "../../shared/coaching-pack-contract";
import {
  AgentMonitorHooksResult,
  DesktopAuthState,
  DesktopBootstrapOrganizationInput,
  DesktopBootstrapOrganizationResult,
  DesktopBrowserSignInResult,
  DesktopExistingUserResolution,
  DesktopSignInOptions,
  SaveConfigPayload,
  SyncObservabilityTier,
} from "../../shared/contracts";
import type { DeadEndTelemetryPayload } from "../../shared/dead-end-telemetry-contract";
import type { DesktopRealtimeApi } from "../../shared/desktop-realtime-contract";
import type { DesktopSessionReplayBridge } from "../../shared/desktop-session-replay-bridge";
import type {
  DiagnosticsData,
  DiagnosticsRequest,
} from "../../shared/diagnostics-contract";
import type { DirectoryScopePickPayload } from "../../shared/directory-scope-ipc-channel";
import type {
  DocsHelpGetPageResult,
  DocsHelpNavResult,
  DocsHelpSearchResult,
  DocsHelpStatus,
} from "../../shared/docs-help-contract";
import type {
  LocalPriorityWriteRequest,
  LocalPriorityWriteResult,
} from "../../shared/local-priority-write-contract";
import type { LocalSessionSourceStatus } from "../../shared/local-session-source-status";
import type { SharedAgentSessionReadOptions } from "../../shared/read-initiator-contract";
import type {
  RendererOtelBridgePayload,
  RendererOtelExportResult,
} from "../../shared/renderer-otel-bridge-constants";
import type { RendererReadyPhase } from "../../shared/renderer-ready-phase";
import type {
  SessionLimitsSnapshot,
  StatuslineCaptureResult,
} from "../../shared/session-limits-channel.js";
import type {
  SharedAgentSessionsCancelReadResult,
  SharedAgentSessionsListGroupsRequest,
  SharedAgentSessionsListGroupsResult,
  SharedAgentSessionsListPageRequest,
  SharedAgentSessionsListPageResult,
  SharedAgentSessionsListRequest,
  SharedAgentSessionsQuery,
} from "../../shared/shared-agent-sessions-contract";
import type {
  SharedBranchesDetailRequest,
  SharedBranchesListRequest,
  SharedBranchesLocalReadRequest,
  SharedBranchTraceResponse,
} from "../../shared/shared-branches-contract";
import type {
  SurfaceAnalyticsIpcPayload,
  SurfaceAnalyticsIpcResult,
} from "../../shared/surface-analytics-ipc-contract";
import type { SyncConsentRecord } from "../../shared/sync-consent";
import type { ThreadViewedResult } from "../../shared/thread-viewership-contract";
import type {
  TranscriptCancelRequest,
  TranscriptForceArchiveRequest,
  TranscriptForceArchiveResult,
  TranscriptPrepareRequest,
  TranscriptPrepareResult,
  TranscriptSaveRequest,
  TranscriptSaveResult,
} from "../../shared/transcript-read-contract";
import type { TranscriptSyncStatusSnapshot } from "../../shared/transcript-sync-status-contract";

export type AgentMonitorUrl = {
  url: string | null;
  ready: boolean;
  planExtractionEnabled: boolean;
  localSessionSourceStatus: LocalSessionSourceStatus;
};

export type SandboxInspectResult = {
  path: string;
  isGitRepo: boolean;
  suggestedPath: string | undefined;
  isRisky: boolean;
  exists?: boolean | undefined;
};

export type AgentMonitorHookResult = AgentMonitorHooksResult;

export type DesktopFeatureFlagState = {
  key: string;
  value: boolean;
  source: "env" | "user" | "default";
};

export type GitHubConnectOpenResult =
  | { ok: true; url: string }
  | {
      ok: false;
      reason: "untrusted_sender" | "invalid_origin" | "open_failed";
    };

export type GitHubConnectOpenRequest = {
  install?: boolean;
  returnTo?: string;
  returnToDesktop?: boolean;
};

export type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
export type { DesktopIdentity } from "@repo/api/src/types/desktop-identity";
export type {
  DesktopAuthState,
  DesktopAuthStatus,
  DesktopBrowserSignInFailure,
  DesktopBrowserSignInResult,
  DesktopExistingUserResolution,
  DesktopSignInOptions,
} from "../../shared/contracts";

export type DesktopApi = {
  platform:
    | "aix"
    | "android"
    | "darwin"
    | "freebsd"
    | "haiku"
    | "linux"
    | "openbsd"
    | "sunos"
    | "win32"
    | "cygwin"
    | "netbsd";
  macOSMajorVersion: number | null;
  getSettings: () => Promise<unknown>;
  getSessionLimits: () => Promise<SessionLimitsSnapshot | null>;
  getStatuslineCaptureEnabled: () => Promise<boolean>;
  setStatuslineCaptureEnabled: (
    enabled: boolean
  ) => Promise<StatuslineCaptureResult>;
  updateSettings: (partial: unknown) => Promise<unknown>;
  getRuntimeStatus: () => Promise<unknown>;
  getTranscriptSyncStatus: () => Promise<TranscriptSyncStatusSnapshot>;
  docsHelp: {
    search: (query: string, limit?: number) => Promise<DocsHelpSearchResult>;
    getPage: (docPath: string) => Promise<DocsHelpGetPageResult>;
    status: () => Promise<DocsHelpStatus>;
    nav: () => Promise<DocsHelpNavResult>;
  };
  getApiKeyStatus: () => Promise<unknown>;
  setApiKey: (apiKey: string) => Promise<unknown>;
  clearApiKey: () => Promise<unknown>;
  getCloudConnectionEnabled: () => Promise<unknown>;
  setCloudConnectionEnabled: (enabled: boolean) => Promise<unknown>;
  getOnboardingState: () => Promise<unknown>;
  completeOnboarding: (payload: unknown) => Promise<unknown>;
  startDeviceOnboarding: (payload: unknown) => Promise<unknown>;
  dismissOnboardingPopup: (payload: { permanent: boolean }) => Promise<unknown>;
  onboardingPopupCta: () => Promise<unknown>;
  setSyncObservabilityTier: (
    tier: SyncObservabilityTier
  ) => Promise<{ tier: SyncObservabilityTier }>;
  getDataSyncLevel: () => Promise<{ level: DataSyncLevel }>;
  setDataSyncLevel: (level: DataSyncLevel) => Promise<{ level: DataSyncLevel }>;
  getOnboardingLocalState?: (payload?: {
    attemptId?: string;
  }) => Promise<unknown>;
  recordDeadEndTelemetry: (
    payload: DeadEndTelemetryPayload
  ) => Promise<{ ok: boolean }>;
  getSyncConsentRecord: () => Promise<SyncConsentRecord>;
  recordSyncConsent: (payload: {
    level: DataSyncLevel;
    organizationId: string | null;
  }) => Promise<{ level: DataSyncLevel; organizationId: string | null }>;
  recordSessionAnalysisAgreement?: () => Promise<{ ok: boolean }>;
  onSyncConsentRecordChanged?: (
    callback: (record: SyncConsentRecord) => void
  ) => () => void;
  pickSandboxDirectory: () => Promise<SandboxInspectResult | null>;
  inspectSandboxPath: (path: string) => Promise<SandboxInspectResult | null>;
  pickDirectoryScopeEntry: () => Promise<DirectoryScopePickPayload | null>;
  checkForUpdate: () => Promise<unknown>;
  applyUpdate: () => Promise<unknown>;
  moveToApplications: () => Promise<boolean>;
  getLogs: () => Promise<unknown>;
  clearLogs: () => Promise<unknown>;
  getLogFilePath: () => Promise<string>;
  openLogFile: () => Promise<unknown>;
  getAppVersion: () => Promise<string>;
  getBinaryPaths: () => Promise<unknown>;
  patchBinaryPaths: (patch: unknown) => Promise<unknown>;
  detectCliTools: () => Promise<unknown>;
  notifyRendererReady: (phase?: RendererReadyPhase) => void;
  exportOtelTelemetry?: (
    payload: RendererOtelBridgePayload
  ) => Promise<RendererOtelExportResult>;
  captureSurfaceAnalytics?: (
    payload: SurfaceAnalyticsIpcPayload
  ) => Promise<SurfaceAnalyticsIpcResult>;
  saveConfig: (payload: string | SaveConfigPayload) => Promise<unknown>;
  findMatchingConfig: () => Promise<unknown>;
  listConfigs: () => Promise<unknown>;
  deleteConfig: (id: string) => Promise<unknown>;
  renameConfig: (id: string, name: string) => Promise<unknown>;
  applyConfig: (id: string) => Promise<unknown>;
  getAgentMonitorUrl: () => Promise<AgentMonitorUrl>;
  openAgentMonitor: () => Promise<unknown>;
  getAgentMonitorHooksEnabled: () => Promise<boolean>;
  setAgentMonitorHooksEnabled: (
    enabled: boolean
  ) => Promise<AgentMonitorHookResult>;
  setAgentMonitorImportPaused: (paused: boolean) => Promise<void>;
  reimportAgentSessions?: () => Promise<void>;
  getAllFlags: () => Promise<{ flags: DesktopFeatureFlagState[] }>;
  onFlagsChanged?: (callback: () => void) => () => void;
  generateCoachingTips: (prompt: string) => Promise<CoachingHarnessResult>;
  installCoachingArtifact: (
    draft: string,
    harness?: string,
    kind?: string
  ) => Promise<CoachingHarnessResult>;
  getCoachingPack: () => Promise<CoachingPackInfo | null>;
  installCoachingPack: (sourceDir: string) => Promise<CoachingPackInfo>;
  /** @deprecated Replaced by in-process dashboard database */
  getAgentMonitorData?: (query: string) => Promise<unknown>;
  agentSessionsApi: {
    componentScopeVersion?: number;
    list: (
      request?: SharedAgentSessionsListRequest
    ) => Promise<AgentSessionListResponse>;
    listPage: (
      request: SharedAgentSessionsListPageRequest
    ) => Promise<SharedAgentSessionsListPageResult>;
    listGroups: (
      request: SharedAgentSessionsListGroupsRequest
    ) => Promise<SharedAgentSessionsListGroupsResult>;
    detail: (
      id: string,
      options?: SharedAgentSessionReadOptions
    ) => Promise<AgentSessionDetail | null>;
    usage: (
      request?: SharedAgentSessionsQuery
    ) => Promise<AgentSessionUsageSummary>;
    analytics: (
      request?: SharedAgentSessionsQuery
    ) => Promise<AgentSessionAnalytics>;
    pageData: (
      request?: SharedAgentSessionsListRequest
    ) => Promise<AgentSessionsPageData>;
    eventsPage?: (
      request: AgentSessionEventsPageRequest
    ) => Promise<AgentSessionEventsPage | null>;
    invocationTree?: (
      request: AgentComponentInvocationSessionTreeRequest
    ) => Promise<AgentComponentInvocationSessionTreePage | null>;
    cancelRead?: (
      token?: string
    ) => Promise<SharedAgentSessionsCancelReadResult>;
    updatePriority?: (
      request: LocalPriorityWriteRequest
    ) => Promise<LocalPriorityWriteResult>;
  };
  branchesApi: {
    list: (request?: SharedBranchesListRequest) => Promise<BranchListResponse>;
    detail: (
      request: string | SharedBranchesDetailRequest
    ) => Promise<BranchPageDetail | null>;
    trace: (id: string) => Promise<SharedBranchTraceResponse>;
    usage: (
      request?: SharedBranchesLocalReadRequest
    ) => Promise<BranchUsageSummary>;
    analytics: (
      request?: SharedBranchesLocalReadRequest
    ) => Promise<BranchAnalytics>;
    updatePriority?: (
      request: LocalPriorityWriteRequest
    ) => Promise<LocalPriorityWriteResult>;
  };
  db: {
    getSessions: () => Promise<SessionRow[]>;
    getSession: (id: string) => Promise<SessionRow | undefined>;
    getSessionDetails: (id: string) => Promise<SessionWithAgents | undefined>;
    markSessionViewed: (id: string) => Promise<ThreadViewedResult>;
    getAgents: (sessionId: string) => Promise<AgentRow[]>;
    getEvents: (sessionId: string, agentId?: string) => Promise<EventRow[]>;
    getDashboardSummary: () => Promise<DashboardSummary>;
    getSessionsWithDetails: () => Promise<SessionWithAgents[]>;
    getSessionsPage: (request?: SessionPageRequest) => Promise<SessionPage>;
    getKanbanPages: (statuses: string[], limit: number) => Promise<KanbanPages>;
    getEventFeed: () => Promise<EventWithSession[]>;
    getEventsWithSession: (sessionId: string) => Promise<EventWithSession[]>;
    getEventCountByType: () => Promise<EventCountByType[]>;
    getTokenAnalytics: () => Promise<TokenAnalytics>;
    getInsights: (
      section: InsightsSection,
      period: InsightsPeriod,
      scope?: InsightsScope
    ) => Promise<
      | DeliveryInsightsResponse
      | UtilizationInsightsResponse
      | AgentsInsightsResponse
    >;
    getAgentHierarchy: (sessionId: string) => Promise<AgentHierarchyNode[]>;
    getAnalytics: (lookbackDays?: number | null) => Promise<AnalyticsData>;
    getWorkflowData: () => Promise<WorkflowQueryData>;
    getCoreFeatures: () => Promise<DashboardCoreFeatures>;
    getSkills: () => Promise<DashboardSkillSummary[]>;
    getTools: () => Promise<DashboardToolSummary[]>;
    getSubAgents: () => Promise<DashboardSubAgentSummary[]>;
    getPlans: (opts?: DashboardListWindow) => Promise<DashboardPlanSummary[]>;
    getPullRequests: (
      opts?: DashboardListWindow
    ) => Promise<DashboardPullRequestSummary[]>;

    getAllSkills: () => Promise<SkillWithInvocations[]>;
    getSkillInvocations: (name: string) => Promise<SkillInvocation[]>;

    getPrStats: () => Promise<PrStats>;
    getPrSessions: (opts?: {
      limit?: number;
      offset?: number;
    }) => Promise<PrSessionGroup[]>;
    getPrList: (opts?: {
      sessionId?: string;
      repo?: string;
      limit?: number;
      offset?: number;
    }) => Promise<PrRecord[]>;
    openPr: (id: string) => Promise<void>;

    listAgentComponents: (
      filters: AgentComponentQueryFilters
    ) => Promise<AgentComponentListResponse>;
    getAgentComponentDetail: (
      slug: string
    ) => Promise<AgentComponentDetail | null>;
    inspectAgentComponentInstall?: (
      revision: AgentComponentInstallRevision
    ) => Promise<AgentComponentInstallInspectResult>;
    installAgentComponentRevision?: (
      request: AgentComponentInstallWriteRequest
    ) => Promise<AgentComponentInstallWriteResult>;
    getAgentComponentFrequency?: (
      slug: string,
      windowDays: number
    ) => Promise<AgentComponentFrequency | null>;
    getAgentComponentsPageData?: (
      request: AgentComponentPageDataRequest
    ) => Promise<AgentComponentPageDataResult>;
    getAgentComponentVersionUsage?: (
      slug: string,
      versionHashes: readonly string[]
    ) => Promise<AgentComponentVersionUsageResponse | null>;

    getDiagnostics: (request?: DiagnosticsRequest) => Promise<DiagnosticsData>;

    getComponentModelTrend: (
      componentKind: string,
      componentKey: string,
      model?: string,
      days?: number,
      fingerprint?: string
    ) => Promise<ComponentModelTrendResponse>;
    getSubagentFrequency: (
      subagentKey: string,
      days?: number,
      fingerprint?: string
    ) => Promise<SubagentFrequencyResponse>;
    isSkillLoaded: (
      skillKey: string,
      fingerprint?: string
    ) => Promise<SkillLoadedResponse>;
  };
  onDbChanged: (
    callback: (payload: { sessionId?: string }) => void
  ) => () => void;
  getDesktopAuthState: () => Promise<DesktopAuthState>;
  beginDesktopSignIn: (
    method?: DesktopSignInMethod,
    emailHint?: string,
    framing?: DesktopSignInFraming,
    options?: DesktopSignInOptions
  ) => Promise<DesktopBrowserSignInResult>;
  cancelDesktopSignIn: () => Promise<void>;
  confirmDesktopSignIn?: () => Promise<void>;
  createBootstrapOrganization?: (
    input: DesktopBootstrapOrganizationInput
  ) => Promise<DesktopBootstrapOrganizationResult>;
  signOutDesktop: () => Promise<void>;
  cloudApiFetch: (
    request: CloudApiFetchRequest
  ) => Promise<CloudApiFetchResult>;
  realtime?: DesktopRealtimeApi;
  prepareTranscript?: (
    request: TranscriptPrepareRequest
  ) => Promise<TranscriptPrepareResult>;
  saveTranscript?: (
    request: TranscriptSaveRequest
  ) => Promise<TranscriptSaveResult>;
  cancelTranscriptPrepare?: (request: TranscriptCancelRequest) => Promise<void>;
  forceArchiveTranscript?: (
    request: TranscriptForceArchiveRequest
  ) => Promise<TranscriptForceArchiveResult>;
  getGitHubIntegrationStatus?: () => Promise<GitHubIntegrationStatus | null>;
  getDesktopIdentity?: () => Promise<DesktopIdentity | null>;
  getSettingsLocalDevice?: () => Promise<unknown>;
  getDesktopFeatureFlags?: () => Promise<DesktopFeatureFlagAssignment | null>;
  setFeatureFlagOverrides?: (
    overrides: Readonly<Record<string, boolean>>
  ) => Promise<boolean>;
  getMainCheckedFeatureFlags?: () => Promise<unknown>;
  onMainCheckedFeatureFlagsChanged?: (callback: () => void) => () => void;
  getE2eSeededFeatureFlags?: () => Promise<DesktopFeatureFlagAssignment | null>;
  openGitHubConnect: (
    request?: GitHubConnectOpenRequest
  ) => Promise<GitHubConnectOpenResult>;
  reportDesktopReplayRecording?: DesktopSessionReplayBridge["reportDesktopReplayRecording"];
  onDesktopAuthStateChanged: (
    callback: (state: DesktopAuthState) => void
  ) => () => void;
  getExistingUserResolution?: () => Promise<DesktopExistingUserResolution>;
  dismissExistingUserPrompt?: () => Promise<void>;
  onExistingUserResolutionChanged?: (
    callback: (resolution: DesktopExistingUserResolution) => void
  ) => () => void;
};

declare global {
  // biome-ignore lint/style/useConsistentTypeDefinitions: Global DOM Window must be interface-merged.
  interface Window {
    desktopApi: DesktopApi;
  }
}
