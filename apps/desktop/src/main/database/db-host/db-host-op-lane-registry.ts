import type { AgentSessionSyncSource } from "../../agent-sync/agent-session-sync-source.js";
import type { BranchReadFacadeMethods } from "../branch-read-facades.js";
import type { DiagnosticsMethods } from "../diagnostics-methods.js";
import type { SqliteAgentDatabase } from "../sqlite-contract.js";

export const DbHostAdmissionLane = {
  BoundedRead: "boundedRead",
  Exclusive: "exclusive",
  Ungated: "ungated",
} as const;
export type DbHostAdmissionLane =
  (typeof DbHostAdmissionLane)[keyof typeof DbHostAdmissionLane];

type InvokeRoutableLane = Exclude<
  DbHostAdmissionLane,
  typeof DbHostAdmissionLane.Exclusive
>;

type SyncSourceOpName = Extract<keyof AgentSessionSyncSource, string>;

type DashboardOpName = Extract<keyof SqliteAgentDatabase["dashboard"], string>;

const EXCLUSIVE_DASHBOARD_OP_NAME = "getInsights" satisfies DashboardOpName;

type DashboardOpLaneMap = {
  [K in DashboardOpName]: K extends typeof EXCLUSIVE_DASHBOARD_OP_NAME
    ? typeof DbHostAdmissionLane.Exclusive
    : InvokeRoutableLane;
};

type BranchReadOpName = Extract<keyof BranchReadFacadeMethods, string>;

const SYNC_SOURCE_OP_LANES = {
  adoptOutboxRowsFromRetiredComputeTargets: DbHostAdmissionLane.Ungated,
  advanceSyncState: DbHostAdmissionLane.Ungated,
  aggregateAnalytics: DbHostAdmissionLane.BoundedRead,
  aggregateUsage: DbHostAdmissionLane.BoundedRead,
  clearAcknowledgedInvocationSyncPart: DbHostAdmissionLane.Ungated,
  clearOutboxEntries: DbHostAdmissionLane.Ungated,
  clearOutboxLaneStall: DbHostAdmissionLane.Ungated,
  close: DbHostAdmissionLane.Ungated,
  countSessions: DbHostAdmissionLane.Ungated,
  countSessionListGroups: DbHostAdmissionLane.BoundedRead,
  deadLetterInvocationSyncPart: DbHostAdmissionLane.Ungated,
  enqueueOutboxEntries: DbHostAdmissionLane.Ungated,
  findExistingSessionIds: DbHostAdmissionLane.Ungated,
  findLocallyOversizedSessions: DbHostAdmissionLane.Ungated,
  listAllSessionCursorRows: DbHostAdmissionLane.Ungated,
  listComponentCursorRows: DbHostAdmissionLane.Ungated,
  listUnreadableComponentCursorRows: DbHostAdmissionLane.Ungated,
  listRepositoryScopedSessionIds: DbHostAdmissionLane.Ungated,
  listSessionCursorPage: DbHostAdmissionLane.Ungated,
  projectSessionList: DbHostAdmissionLane.BoundedRead,
  listTopSessionCursorRows: DbHostAdmissionLane.Ungated,
  listUpdatedSessionCursorRows: DbHostAdmissionLane.Ungated,
  loadComponentRows: DbHostAdmissionLane.Ungated,
  loadPendingOutboxIds: DbHostAdmissionLane.Ungated,
  loadPendingOutboxRetryState: DbHostAdmissionLane.Ungated,
  loadPendingSessionOutboxEngineState: DbHostAdmissionLane.Ungated,
  loadInvocationSyncParents: DbHostAdmissionLane.Ungated,
  loadReadyInvocationSyncParts: DbHostAdmissionLane.Ungated,
  loadSessionBranchLinkKeys: DbHostAdmissionLane.Ungated,
  loadSessionDocumentArtifactRefs: DbHostAdmissionLane.Ungated,
  loadSessionEventCounts: DbHostAdmissionLane.Ungated,
  loadSessionEventPage: DbHostAdmissionLane.Ungated,
  loadSessionInvocationTree: DbHostAdmissionLane.Ungated,
  loadSessionTokenEvents: DbHostAdmissionLane.Ungated,
  loadSyncState: DbHostAdmissionLane.Ungated,
  loadSyncedSessions: DbHostAdmissionLane.BoundedRead,
  loadUsageSessions: DbHostAdmissionLane.BoundedRead,
  markOutboxDeadLettered: DbHostAdmissionLane.Ungated,
  markOutboxWithheld: DbHostAdmissionLane.Ungated,
  prepareInvocationSyncTarget: DbHostAdmissionLane.Ungated,
  recordLaneGiveUp: DbHostAdmissionLane.Ungated,
  recordLaneRun: DbHostAdmissionLane.Ungated,
  rePendWithheldOutbox: DbHostAdmissionLane.Ungated,
  reEnqueueRecoveredDeadLetter: DbHostAdmissionLane.Ungated,
  recoverInvocationSyncDeadLetters: DbHostAdmissionLane.Ungated,
  readSyncBurndown: DbHostAdmissionLane.Ungated,
  recordActivityTilingDebt: DbHostAdmissionLane.Ungated,
  recordInvocationSyncRetry: DbHostAdmissionLane.Ungated,
  recordOutboxRetry: DbHostAdmissionLane.Ungated,
  readSessionCompactFilterCapabilities: DbHostAdmissionLane.Ungated,
  loadClaudeCodeTelemetryDropCounters: DbHostAdmissionLane.Ungated,
  loadClaudeCodeTelemetryPendingSessions: DbHostAdmissionLane.BoundedRead,
  markClaudeCodeTelemetryDropCountersDelivered: DbHostAdmissionLane.Ungated,
  recordClaudeCodeTelemetryAbandoned: DbHostAdmissionLane.Ungated,
  recordClaudeCodeTelemetryDelivered: DbHostAdmissionLane.Ungated,
  recordClaudeCodeTelemetryRejection: DbHostAdmissionLane.Ungated,
  recordClaudeCodeTelemetrySessionAbsent: DbHostAdmissionLane.Ungated,
  requeueOwedActivityTilings: DbHostAdmissionLane.Ungated,
  reconcileOperationEvidenceReplay: DbHostAdmissionLane.Ungated,
  settleActivityTilingDebt: DbHostAdmissionLane.Ungated,
  settlePriorityUploads: DbHostAdmissionLane.Ungated,
  resolveComponentSessionIds: DbHostAdmissionLane.BoundedRead,
  loadSessionLocCosts: DbHostAdmissionLane.BoundedRead,
} satisfies Record<SyncSourceOpName, InvokeRoutableLane>;

export type DeclaredSyncSourceOpName = keyof typeof SYNC_SOURCE_OP_LANES;

const DASHBOARD_OP_LANES = {
  getAnalytics: DbHostAdmissionLane.BoundedRead,
  getCoreFeatures: DbHostAdmissionLane.BoundedRead,
  getInsights: DbHostAdmissionLane.Exclusive,
  getPlans: DbHostAdmissionLane.BoundedRead,
  getPullRequests: DbHostAdmissionLane.BoundedRead,
  getSkills: DbHostAdmissionLane.BoundedRead,
  getSubAgents: DbHostAdmissionLane.BoundedRead,
  getTokenAnalytics: DbHostAdmissionLane.BoundedRead,
  getTools: DbHostAdmissionLane.BoundedRead,
  getWorkflowData: DbHostAdmissionLane.BoundedRead,
} satisfies DashboardOpLaneMap;

export type DeclaredDashboardOpName = keyof typeof DASHBOARD_OP_LANES;
type DiagnosticsOpName = Extract<
  keyof DiagnosticsMethods["diagnostics"],
  string
>;

const DIAGNOSTICS_OP_LANES = {
  getData: DbHostAdmissionLane.BoundedRead,
  listOpencodeWithheldScanPaths: DbHostAdmissionLane.Ungated,
  recordOpencodeWithheld: DbHostAdmissionLane.Ungated,
} satisfies Record<DiagnosticsOpName, InvokeRoutableLane>;

export type DeclaredDiagnosticsOpName = keyof typeof DIAGNOSTICS_OP_LANES;

const BRANCH_READ_OP_LANES = {
  readBranchCanonicalActivityRows: DbHostAdmissionLane.BoundedRead,
  readBranchMetricEventEvidence: DbHostAdmissionLane.BoundedRead,
} satisfies Record<BranchReadOpName, InvokeRoutableLane>;

export type DeclaredBranchReadOpName = keyof typeof BRANCH_READ_OP_LANES;

export const DB_HOST_OP_LANE_REGISTRY: ReadonlyArray<
  readonly [
    prefix: string,
    lanes: Readonly<Record<string, DbHostAdmissionLane>>,
  ]
> = [
  ["syncSource", SYNC_SOURCE_OP_LANES],
  ["dashboard", DASHBOARD_OP_LANES],
  ["diagnostics", DIAGNOSTICS_OP_LANES],
  ["", BRANCH_READ_OP_LANES],
];

export const BOUNDED_READ_OPS: ReadonlySet<string> = new Set(
  opPathsForLane(DbHostAdmissionLane.BoundedRead)
);

export const EXCLUSIVE_OPS: ReadonlySet<string> = new Set(
  opPathsForLane(DbHostAdmissionLane.Exclusive)
);

export const DB_HOST_EXCLUSIVE_OP =
  `dashboard.${EXCLUSIVE_DASHBOARD_OP_NAME}` as const;

function opPathsForLane(lane: DbHostAdmissionLane): string[] {
  return DB_HOST_OP_LANE_REGISTRY.flatMap(([prefix, lanes]) =>
    laneOpPaths(prefix, lanes, lane)
  );
}

function laneOpPaths(
  prefix: string,
  lanes: Readonly<Record<string, DbHostAdmissionLane>>,
  lane: DbHostAdmissionLane
): string[] {
  return Object.entries(lanes)
    .filter(([, declared]) => declared === lane)
    .map(([name]) => (prefix === "" ? name : `${prefix}.${name}`));
}
