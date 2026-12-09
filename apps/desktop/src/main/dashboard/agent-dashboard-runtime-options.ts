import type { Harness } from "@repo/lib/harness/types";
import type { BrowserWindow, WebContents } from "electron";
import type { AgentMonitorRuntimeStatus } from "../../shared/agent-monitor-status.js";
import type { ReadSessionDeadLetterState } from "../agent-sync/agent-session-dead-letter-sync-state.js";
import type { SyncLaneBatchEmit } from "../agent-sync/sync-lane-cloud-health.js";
import type { CollectorEnabledState } from "../collectors/engine/collection-mode.js";
import type { AttributionEvidenceResendStateStore } from "../parse-policy/attribution-evidence-resend-trigger.js";
import type { DesktopAccountAdmission } from "../session/desktop-account-admission.js";
import type { SessionMeshHookSink } from "../session-mesh/session-mesh-hook-contract.js";
import type { GoldenModeConfig } from "../settings/golden-mode.js";
import type { DesktopImportHealthEventInput } from "../telemetry/app-otel-runtime-import-health.js";
import type { DesktopIpcPerfEventInput } from "../telemetry/app-otel-runtime-ipc.js";

export type AgentCaptureCoreOptions = {
  getWindow: () => BrowserWindow | null;
  onSessionMeshHookEvent?: SessionMeshHookSink;
  onSessionMeshReady?: () => void;
  whenInitialDashboardDataServed?: () => Promise<void>;
  whenInitialBackgroundWorkAllowed?: () => Promise<void>;
  waitForRendererBackgroundSlot?: () => Promise<void>;
  hasRecentRendererRead?: () => boolean;
  onInitialCollectorImportComplete?: () => void;
  getApiKey?: () => string | null;
  getAccessToken?: () => Promise<string | null>;
  getApiOrigin?: () => string;
  getComputeTargetId?: () => string | null;
  getSyncComputeTargetId?: () => string | null;
  readSessionDeadLetterState?: ReadSessionDeadLetterState;
  injectSyncBackfillIds?: (
    ids: readonly string[],
    capturedSourceKey: string | null
  ) => void;
  getUserIdentity?: () => {
    userId: string | null;
    organizationId: string | null;
  } | null;
  subscribeUserIdentityChanged?: (listener: () => void) => () => void;
  getAccountAdmission?: () => DesktopAccountAdmission | null;
  isDesktopSessionSignedOut?: () => boolean;
  getCollectorEnabledState?: () => CollectorEnabledState;
  isClaudeCodeOtelCaptureEnabled?: () => boolean;
  attributionEvidenceResendState?: AttributionEvidenceResendStateStore;
  onTerminalFailure: (reason: string) => void;
  setAgentMonitorRuntimeStatus: (status: AgentMonitorRuntimeStatus) => void;
  onSessionTerminal?: (notice: { sessionId: string; status: string }) => void;
  onTranscriptHookEvent?: (
    hookType: string,
    data: Record<string, unknown>
  ) => void;
  onLiveTranscriptActivity?: (
    harness: Harness,
    externalSessionId: string,
    sourcePath: string,
    changedPaths?: readonly string[]
  ) => void;
  onLocalSessionDataChanged?: () => void;
  onLocalSessionSealed?: (sessionId: string) => void;
  onInitialSessionProjectionReady?: () => void;
  userDataPath?: string;
  golden?: GoldenModeConfig | null;
  log?: (scope: string, message: string) => void;
  emitImportHealth?: (input: DesktopImportHealthEventInput) => void;
  emitSyncBatch?: SyncLaneBatchEmit;
};

export type AgentDashboardIpcShellOptions = {
  isTrustedSender: (sender: WebContents) => boolean;
  onRendererDbRead?: () => void;
  onFirstDbIpcServed?: () => void;
  emitIpcPerf?: (input: DesktopIpcPerfEventInput) => void;
};

export type AgentDashboardDesignSystemRuntimeOptions = AgentCaptureCoreOptions &
  AgentDashboardIpcShellOptions;

export type AgentDashboardLog = NonNullable<AgentCaptureCoreOptions["log"]>;

export type InvokeStoreOp = (
  name: string,
  args?: unknown[]
) => Promise<unknown>;
