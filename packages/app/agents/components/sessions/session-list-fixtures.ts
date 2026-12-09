import type {
  AgentSessionAnalytics,
  AgentSessionListItem,
  AgentSessionUsageSummary,
} from "@repo/api/src/types/agent-session";
import {
  AgentSessionViewerScope,
  SessionPrLifecycleStatus,
} from "@repo/api/src/types/agent-session";
import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
  NumberFormat,
} from "@repo/api/src/types/custom-field";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { BasicUser } from "@repo/api/src/types/user";
import { CostAvailability } from "@repo/app/agents/lib/cost-availability";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type { SessionSummaryDeltas } from "@repo/app/agents/lib/session-summary-deltas";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";

export function createAgentSessionListItemFixture(
  overrides: Partial<Record<keyof AgentSessionListItem, unknown>> &
    Record<string, unknown> = {}
): AgentSessionListItem {
  return {
    agentCount: 2,
    awaitingInputSince: null,
    baseBranch: "main",
    branch: "fea-2036",
    cacheReadTokens: 1200,
    cacheWriteTokens: 400,
    computeTarget: {
      id: "compute-target-1",
      isOnline: true,
      lastAgentSessionSyncAt: new Date("2026-06-01T14:50:00.000Z"),
      lastSeenAt: new Date("2026-06-01T15:00:00.000Z"),
      machineName: "MacBook Pro",
    },
    cwd: "/workspace/closedloop-ai",
    endedAt: new Date("2026-06-01T14:45:00.000Z"),
    errorCount: 0,
    estimatedCost: 4.25,
    externalSessionId: "external-session-1",
    harness: "codex",
    id: "session-1",
    inputTokens: 48_000,
    lastActivityAt: new Date("2026-06-01T14:44:00.000Z"),
    lastSyncedAt: new Date("2026-06-01T14:45:00.000Z"),
    model: "gpt-5.5",
    name: "Shared sessions list extraction",
    outputTokens: 12_000,
    prs: [
      {
        num: 42,
        title: "Add session PR columns",
        status: SessionPrLifecycleStatus.Open,
      },
      {
        num: 43,
        title: "Merge session sync",
        status: SessionPrLifecycleStatus.Merged,
      },
    ],
    prsMerged: 1,
    project: null,
    repositoryFullName: "closedloop-ai/closedloop-ai",
    sourceArtifactId: "artifact-1",
    sourceLoopId: "loop-1",
    startedAt: new Date("2026-06-01T13:30:00.000Z"),
    status: "completed",
    toolUseCount: 14,
    updatedAt: new Date("2026-06-01T14:44:00.000Z"),
    user: {
      avatarUrl: null,
      email: "daveth.oakhurst@closedloop.ai",
      firstName: "Daveth",
      id: "user-1",
      lastName: "Oakhurst",
    },
    worktreePath: "/workspace/closedloop-ai-fea-1515",
    ...overrides,
  } as AgentSessionListItem;
}

export const populatedAgentSessionListFixtures: AgentSessionListItem[] = [
  createAgentSessionListItemFixture(),
  createAgentSessionListItemFixture({
    awaitingInputSince: new Date("2026-06-02T10:00:00.000Z"),
    cwd: null,
    endedAt: null,
    externalSessionId: "external-waiting-session",
    id: "session-2",
    model: "claude-opus-4.1",
    name: null,
    repositoryFullName: "closedloop-ai/desktop",
    startedAt: new Date("2026-06-02T09:00:00.000Z"),
    status: "waiting",
    updatedAt: new Date("2026-06-02T10:05:00.000Z"),
    worktreePath: "/workspace/closedloop-electron",
  }),
];

export const mixedAgentSessionListFixtures: AgentSessionListItem[] = [
  createAgentSessionListItemFixture({
    id: "session-name",
    name: "Named Session",
  }),
  createAgentSessionListItemFixture({
    awaitingInputSince: new Date("2026-06-03T12:00:00.000Z"),
    cwd: null,
    endedAt: null,
    externalSessionId: "external-name-fallback",
    branch: null,
    id: "session-external",
    model: null,
    name: null,
    status: "waiting",
  }),
  createAgentSessionListItemFixture({
    cwd: null,
    id: "session-worktree",
    name: "Worktree fallback",
    repositoryFullName: "closedloop-ai/repo-fallback",
    worktreePath: "/worktrees/shared-list",
  }),
  createAgentSessionListItemFixture({
    cacheReadTokens: null,
    cacheWriteTokens: null,
    branch: "",
    cwd: null,
    endedAt: null,
    estimatedCost: null,
    id: "session-unknown",
    inputTokens: null,
    name: "Unknown location row",
    outputTokens: null,
    repositoryFullName: null,
    startedAt: null,
    updatedAt: null,
    worktreePath: null,
  }),
  createAgentSessionListItemFixture({
    id: "session-unresolved-remote",
    name: "Unresolved remote, numbered worktree",
    repositoryFullName: null,
    branch: "marisol/nightly-review",
    prs: [
      {
        num: 33,
        title: "Nightly review crew worker",
        status: SessionPrLifecycleStatus.Open,
      },
    ],
    prsMerged: 0,
    cwd: "/Users/cosimo.corrigan/Code/3",
    worktreePath: "/Users/cosimo.corrigan/Code/3",
  }),
];

export function createAgentSessionUsageSummaryFixture(
  viewerScope: AgentSessionUsageSummary["viewerScope"],
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return {
    apiEstimatedCost: 0,
    byHarness: [],
    byModel: [],
    byRepository: [],
    byUser: [],
    earliestSessionAt: null,
    latestSessionAt: null,
    lastSyncTargets: [],
    subscriptionEstimatedCost: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalSessions: 1,
    viewerScope,
    ...overrides,
  };
}

export function createAgentSessionAnalyticsFixture(
  viewerScope: AgentSessionAnalytics["viewerScope"] = AgentSessionViewerScope.Organization,
  overrides: Partial<AgentSessionAnalytics> = {}
): AgentSessionAnalytics {
  return {
    byAgentType: [
      {
        agentType: "coder",
        avgDurationMs: 120_000,
        count: 3,
        failedCount: 0,
        successCount: 3,
      },
    ],
    byProject: [
      {
        estimatedCost: 3.25,
        inputTokens: 1200,
        outputTokens: 800,
        projectId: "project-1",
        projectName: "Platform",
        projectSlug: "platform",
        sessionCount: 2,
      },
    ],
    byRepository: [
      {
        errorCount: 0,
        estimatedCost: 3.25,
        inputTokens: 1200,
        outputTokens: 800,
        repositoryFullName: "closedloop-ai/closedloop-ai",
        sessionCount: 2,
      },
    ],
    byTool: [
      {
        errorCount: 0,
        invocationCount: 4,
        sessionCount: 2,
        toolName: "apply_patch",
      },
    ],
    viewerScope,
    ...overrides,
  };
}

export function createSessionTableRowFixture(
  overrides: Partial<SessionTableRow> = {}
): SessionTableRow {
  return {
    costAvailability: CostAvailability.Available,
    costLabel: "$4.12",
    costValue: 4.12,
    durationLabel: "12m",
    durationMs: 12 * MINUTE_MS,
    harness: "claude",
    id: "ses-1",
    lastActivityLabel: "5m ago",
    lastActivityAtMs: SESSION_FIXTURE_NOW_MS - 5 * MINUTE_MS,
    mergeStatusLabel: null,
    name: "agent/refactor-auth-guard",
    pullRequestSummaryLabel: null,
    pullRequests: [],
    startedLabel: "2h ago",
    startedAtMs: SESSION_FIXTURE_NOW_MS - 2 * HOUR_MS,
    status: SESSION_STATUS.ACTIVE,
    ...overrides,
  };
}

export function createSessionSummaryDeltasFixture(
  overrides: Partial<SessionSummaryDeltas> = {}
): SessionSummaryDeltas {
  return {
    deliveryCompared: true,
    label: "vs. prior 30 days",
    prsShipped: { delta: 0, deltaPolarity: MetricPolarity.HigherIsBetter },
    sessions: { delta: 0, deltaPolarity: MetricPolarity.HigherIsBetter },
    tokens: { delta: -52, deltaPolarity: MetricPolarity.Neutral },
    totalCost: { delta: 0, deltaPolarity: MetricPolarity.LowerIsBetter },
    ...overrides,
  };
}

export function createFullyPopulatedSessionsUsageFixture(): AgentSessionUsageSummary {
  return createAgentSessionUsageSummaryFixture(
    AgentSessionViewerScope.Organization,
    {
      apiEstimatedCost: 412,
      mergedLocPerDollar: 3.5,
      mergedPrCount: 7,
      totalEstimatedCost: 412,
      totalInputTokens: 900,
      totalOutputTokens: 100,
      totalSessions: 12,
    }
  );
}

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export const SESSION_FIXTURE_NOW_MS = Date.parse("2026-06-01T15:00:00.000Z");

export function createSessionCustomFieldFixture(
  overrides: Partial<CustomFieldWithOptions> = {}
): CustomFieldWithOptions {
  return {
    createdAt: new Date(SESSION_FIXTURE_NOW_MS),
    createdById: "user-fixture",
    currencyCode: null,
    customLabel: null,
    customLabelPosition: null,
    description: null,
    entityTypes: [CustomFieldEntityType.Session],
    enumOptions: [],
    fieldType: CustomFieldType.Text,
    id: "summary",
    isGlobalToOrg: false,
    isSearchable: true,
    isSortable: true,
    name: "Summary",
    numberFormat: NumberFormat.None,
    organizationId: "org-fixture",
    precision: null,
    referenceTargetSources: [],
    showInTable: true,
    updatedAt: new Date(SESSION_FIXTURE_NOW_MS),
    ...overrides,
  };
}

export const SESSION_ASSIGNEE_FIXTURE: BasicUser = {
  avatarUrl: null,
  email: "ada@example.test",
  firstName: "Ada",
  id: "user-assignee",
  lastName: "Lovelace",
};
export const SESSION_UPLOADER_FIXTURE: BasicUser = {
  avatarUrl: null,
  email: "sam@example.test",
  firstName: "Sam",
  id: "user-uploader",
  lastName: "Uploader",
};
export const SESSION_CREATOR_FIXTURE: BasicUser = {
  avatarUrl: null,
  email: "grace@example.test",
  firstName: "Grace",
  id: "user-creator",
  lastName: "Hopper",
};
