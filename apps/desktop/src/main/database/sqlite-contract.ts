import type {
  AgentsInsightsResponse,
  DeliveryInsightsResponse,
  InsightsPeriod,
  InsightsSection,
  UtilizationInsightsResponse,
} from "@closedloop-ai/loops-api/insights";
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
  SessionPage,
  SessionPageRequest,
  SessionRow,
  SessionWithAgents,
  TokenAnalytics,
  WorkflowQueryData,
} from "../../shared/agent-db-contract.js";
import type { AgentSessionSyncSource } from "../agent-sync/agent-session-sync-source.js";
import type { Harness, NormalizedSession } from "../collectors/types.js";
import type { MeteredUsageRow } from "../cost/reconciliation-worker.js";
import type {
  HookData,
  HookHarness,
  Importer,
  TokenUsageCounts,
  TokenUsageRow,
} from "../dashboard/agent-dashboard-db-types.js";
import type { ClaudeCodeOtelSideTableSignal } from "../otel/claude-code-otel-signal-contract.js";
import type { ClaudeCodeOtelPersistenceSummary } from "../otel/claude-code-persistence.js";
import type { ClaudeCodeSignalDropReason } from "../otel/claude-code-signal-drop.js";
import type { ParsePolicy } from "../parse-policy/parse-policy.js";
import type { StorePerfDiagnostics } from "../telemetry/telemetry-protocol.js";
import type { AnalyticsRollupRecomputeResult } from "./analytics-recompute.js";
import type { BranchReadFacadeMethods } from "./branch-read-facades.js";
import type { CollectorIngestStoreRow } from "./collector-ingest-store.js";
import type { StorePerfSampler } from "./db-host/store-perf-sampler.js";
import type { DiagnosticsMethods } from "./diagnostics-methods.js";
import type { Prisma } from "./generated/client.js";
import type { openMigrationDatabase } from "./migration/migration-executor.js";
import type { MigrationStep } from "./migration/migration-runner.js";
import type { DbHostPrisma, DesktopPrisma } from "./prisma-client.js";
import type {
  SessionIdentity,
  SessionIdentityProvider,
  SessionOwnerClaimResult,
} from "./session-owner-identity.js";
import type { StoreHealthMethods } from "./store-health-methods.js";
import type { TranscriptExtract } from "./transcript.js";
import type { TranscriptSyncStore } from "./transcript-sync-store.js";
import type {
  createWriteQueue,
  WriteQueueTaskObserver,
} from "./write-queue.js";

export type SqliteAgentDatabase = StoreHealthMethods &
  BranchReadFacadeMethods &
  DiagnosticsMethods & {
    backend: "sqlite";
    connection: null;
    importer: Importer;
    syncSource: AgentSessionSyncSource;
    transcriptSync: TranscriptSyncStore;
    collectorIngestStores: {
      loadAll(): Promise<CollectorIngestStoreRow[]>;
      save(
        storeKey: string,
        formatVersion: number,
        payload: string
      ): Promise<void>;
    };
    sessions: {
      getById(id: string): Promise<SessionRow | undefined>;
      count(): Promise<number>;
      getAll(): Promise<SessionRow[]>;
      getActive(): Promise<SessionRow[]>;
      getDetailsById(id: string): Promise<SessionWithAgents | undefined>;
      getActiveWithDetails(): Promise<SessionWithAgents[]>;
      getHistoricalWithDetails(): Promise<SessionWithAgents[]>;
      getAllWithDetails(): Promise<SessionWithAgents[]>;
      getPage(request?: SessionPageRequest): Promise<SessionPage>;
      getKanbanPages(statuses: string[], limit: number): Promise<KanbanPages>;
      invalidateHistoricalDetails(): void;
      handleSessionMutation(sessionId: string): Promise<void>;
    };
    agents: {
      getBySession(sessionId: string): Promise<AgentRow[]>;
      getBySessionWithChildren(
        sessionId: string
      ): Promise<AgentHierarchyNode[]>;
    };
    events: {
      getBySession(sessionId: string): Promise<EventRow[]>;
      getBySessionAndAgent(
        sessionId: string,
        agentId: string
      ): Promise<EventRow[]>;
      getAll(): Promise<EventWithSession[]>;
      getWithSession(sessionId: string): Promise<EventWithSession[]>;
      getCountByType(): Promise<EventCountByType[]>;
    };
    tokenUsage: {
      replace(
        sessionId: string,
        model: string,
        counts: TokenUsageCounts,
        now: string,
        tx?: Prisma.TransactionClient
      ): Promise<void>;
      getBySession(sessionId: string): Promise<TokenUsageRow[]>;
    };
    claudeCodeOtel: {
      persistSignals(
        signals: ClaudeCodeOtelSideTableSignal[]
      ): Promise<ClaudeCodeOtelPersistenceSummary>;
      recordSignalDrop(input: {
        harness: string;
        reason: ClaudeCodeSignalDropReason;
        count: number;
      }): Promise<void>;
    };
    codexOtel: {
      persistBatch(batch: unknown): Promise<void>;
    };
    dashboard: {
      getTokenAnalytics(
        now?: Date,
        lookbackDays?: number | null
      ): Promise<TokenAnalytics>;
      getInsights(
        section: InsightsSection,
        period: InsightsPeriod,
        now?: Date
      ): Promise<
        | DeliveryInsightsResponse
        | UtilizationInsightsResponse
        | AgentsInsightsResponse
      >;
      getAnalytics(
        now?: Date,
        lookbackDays?: number | null
      ): Promise<AnalyticsData>;
      getWorkflowData(): Promise<WorkflowQueryData>;
      getCoreFeatures(): Promise<DashboardCoreFeatures>;
      getSkills(): Promise<DashboardSkillSummary[]>;
      getTools(): Promise<DashboardToolSummary[]>;
      getSubAgents(): Promise<DashboardSubAgentSummary[]>;
      getPlans(opts?: DashboardListWindow): Promise<DashboardPlanSummary[]>;
      getPullRequests(
        opts?: DashboardListWindow
      ): Promise<DashboardPullRequestSummary[]>;
    };
    getSummary(): Promise<DashboardSummary>;
    prisma: DesktopPrisma;
    writeQueue: ReturnType<typeof createWriteQueue>;
    run(sql: string, ...params: unknown[]): Promise<void>;
    processEvent(
      hookType: string,
      data: HookData,
      harness: HookHarness
    ): Promise<boolean>;
    recordCollectionModeViolation(
      harness: string,
      externalSessionId: string
    ): Promise<void>;
    loadMeteredUsageRows(cutoffIso: string): Promise<MeteredUsageRow[]>;
    listStaleRevisionSessions(currentRevision: number): Promise<
      Array<{
        id: string;
        harness: string | null;
        status: string;
        lastActivityAt: string;
        /**
         * ISS-14772: the stamp, so a maintenance-sentinel park is visible. The
         * facade always selects it; optional only so a test double may omit it,
         * which reads as "not parked".
         */
        dataRevision?: number;
      }>
    >;
    now(): string | Promise<string>;
    listExistingSessionIds(): Promise<Set<string>>;
    rebuildSessionFromParse(
      session: NormalizedSession,
      harness: Harness,
      projectionRevision?: string | null,
      parsePolicy?: ParsePolicy
    ): Promise<{
      rebuilt: boolean;
      activeRace: boolean;
      needsResync?: boolean;
    }>;
    claimProjectionCandidate(
      sessionId: string,
      revision: string
    ): Promise<void>;
    releaseProjectionCandidate(sessionId: string): Promise<void>;
    rebuildComponentInvocationsFromStoredRows(
      sessionId: string,
      currentRevision: number,
      parsePolicy?: ParsePolicy
    ): Promise<{
      rebuilt: boolean;
      activeRace: boolean;
      needsResync?: boolean;
    }>;
    deleteSessionRow(sessionId: string): Promise<boolean>;
    recomputeAnalyticsRollups(
      sessionIds: string[]
    ): Promise<AnalyticsRollupRecomputeResult>;
    captureRepoIdentity(
      gitPath: string,
      cwd: string
    ): Promise<{ repoFullName: string | null }>;
    runHistoricalBackfill(gitPath: string, batchSize: number): Promise<number>;
    propagateAllBranchPrLinks(): Promise<number>;
    removeUnauthoredBranchPrLinks(): Promise<number>;
    normalizeStoredTimestampFormats(): Promise<number>;
    whenBootMaintenanceSettled(): Promise<void>;
    claimSessionOwnerIdentity(
      identity: SessionIdentity | null
    ): Promise<SessionOwnerClaimResult>;
    close(): Promise<void>;
  };

export type DbHostAgentDatabase = Omit<SqliteAgentDatabase, "prisma"> & {
  readonly prisma: DbHostPrisma;
};

export type OpenSqliteAgentDatabaseOptions = {
  dataDir: string;
  detectBillingMode: (harness: string, model?: string | null) => string;
  emit?: (sessionId: string) => void;
  onCommittedWrite?: () => void;
  onWriteTaskPhase?: WriteQueueTaskObserver;
  onSessionTerminal?: (notice: { sessionId: string; status: string }) => void;
  extractTranscript?: (path: string) => TranscriptExtract | null;
  getUserIdentity?: SessionIdentityProvider;
  resolveGitPath?: () => string;
  log?: (message: string) => void;
  now?: () => string;
  staleMinutes?: number;
  staleSessionSweepIntervalMs?: number;
  retentionDays?: number;
  openMigrationDatabase?: typeof openMigrationDatabase;
  onMigrationStep?: (step: MigrationStep) => void;
  onStorePerfSample?: (sample: StorePerfDiagnostics) => void;
  storePerfSampleIntervalMs?: number;
  onStorePerfSamplerStarted?: (sampler: StorePerfSampler) => void;
  rowDigestSupportProbe?: () => Promise<boolean>;
};
