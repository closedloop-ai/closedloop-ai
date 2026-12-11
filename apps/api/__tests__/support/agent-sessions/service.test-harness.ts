import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import {
  AgentSessionListCapability,
  type AgentSessionListPageInfo,
} from "@repo/api/src/types/agent-session-list-contract";
import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import type { Prisma } from "@repo/database";
import { Decimal } from "@repo/database/generated/internal/prismaNamespace";
import type { Mock } from "vitest";
import { vi } from "vitest";
import { z } from "zod";
import type {
  AnalyticsProjectAssignmentRecord,
  AnalyticsProjectSummaryRecord,
  AnalyticsSessionRecord,
} from "@/app/agent-sessions/service/records";
import { mocks } from "./service.test-mocks";

export const DEFAULT_LIST_PAGE_ECHO: AgentSessionListPageInfo = {
  capability: AgentSessionListCapability.ServerPaginationV1,
  limit: 25,
  offset: 0,
};

export const SESSION_STARTED_AT = new Date("2026-05-20T17:00:00.000Z");
export const SESSION_UPDATED_AT = new Date("2026-05-20T17:05:00.000Z");

export function installDb(db: Record<string, unknown>) {
  const {
    artifact: artifactOverride,
    artifactLink: artifactLinkOverride,
    branchMaterializationRetry: branchMaterializationRetryOverride,
    computeTarget: computeTargetOverride,
    project: projectOverride,
    publicRepository: publicRepositoryOverride,
    sessionDetail: sessionDetailOverride,
    ...dbWithoutDefaults
  } = db;
  const artifactDefaults = {
    groupBy: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    findMany: vi.fn().mockResolvedValue([]),
  };
  const projectDefaults = {
    findMany: vi.fn().mockResolvedValue([]),
  };
  const artifactLinkDefaults = {
    createMany: vi.fn().mockResolvedValue({ count: 0 }),
    findFirst: vi.fn().mockResolvedValue(null),
    findMany: vi.fn().mockResolvedValue([]),
  };
  const computeTargetDefaults = {
    findFirst: vi.fn().mockResolvedValue({ id: "target-1" }),
    update: vi.fn().mockResolvedValue({ id: "target-1" }),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };
  const dbWithDefaults = {
    $executeRaw: vi.fn(),
    $queryRawUnsafe: vi
      .fn()
      .mockResolvedValue([
        { toolUseCount: 0n, errorCount: 0n, maxEventCreatedAt: null },
      ]),
    sessionTranscript: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    pullRequestDetail: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    $queryRaw: vi.fn().mockResolvedValue([]),
    organization: {
      findUnique: vi.fn().mockResolvedValue({ settings: null }),
    },
    commentThread: {
      groupBy: vi.fn().mockResolvedValue([]),
    },
    customFieldValue: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    artifactActivityEvent: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    ...dbWithoutDefaults,
    sessionDetail: {
      ...withDerivedSessionDetailFindMany(
        sessionDetailOverride as Record<string, unknown> | undefined
      ),
    },
    artifactLink: {
      ...artifactLinkDefaults,
      ...((artifactLinkOverride as Record<string, unknown> | undefined) ?? {}),
    },
    computeTarget: {
      ...computeTargetDefaults,
      ...((computeTargetOverride as Record<string, unknown> | undefined) ?? {}),
    },
    artifact: {
      ...artifactDefaults,
      ...((artifactOverride as Record<string, unknown> | undefined) ?? {}),
    },
    project: {
      ...projectDefaults,
      ...((projectOverride as Record<string, unknown> | undefined) ?? {}),
    },
    publicRepository: {
      findMany: vi.fn().mockResolvedValue([]),
      ...((publicRepositoryOverride as Record<string, unknown> | undefined) ??
        {}),
    },
    branchMaterializationRetry: {
      findMany: vi.fn().mockResolvedValue([]),
      ...((branchMaterializationRetryOverride as
        | Record<string, unknown>
        | undefined) ?? {}),
    },
    gitHubInstallationRepository: {
      findMany: vi.fn().mockResolvedValue([]),
      ...(((dbWithoutDefaults as Record<string, unknown>)
        .gitHubInstallationRepository as Record<string, unknown> | undefined) ??
        {}),
    },
  };
  mocks.withDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(dbWithDefaults)
  );
  mocks.withDb.tx.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(dbWithDefaults)
  );
}

function withDerivedSessionDetailFindMany(
  override: Record<string, unknown> | undefined
): Record<string, unknown> {
  const provided = override ?? {};
  const findFirst = provided.findFirst;
  if (typeof findFirst !== "function" || provided.findMany) {
    return provided;
  }
  return {
    ...provided,
    findMany: vi.fn(async (args: unknown) => {
      const row = await (findFirst as (args: unknown) => unknown)(args);
      return row ? [row] : [];
    }),
  };
}

export function buildSyncedSession(
  overrides: Partial<SyncedAgentSession> = {}
) {
  return {
    externalSessionId: "sess-1",
    name: "Session One",
    status: "active",
    harness: "claude",
    cwd: "/tmp/worktree",
    model: "claude-sonnet-4",
    startedAt: SESSION_STARTED_AT.toISOString(),
    updatedAt: SESSION_UPDATED_AT.toISOString(),
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...overrides,
  };
}

export const PERSISTED_SESSION_ARTIFACT_ID = "persisted-session-1";

const PERSISTED_SESSION_CREATED_AT = new Date("2015-01-01T00:00:00.000Z");

type PersistedSessionDetailReadBack = {
  artifactId: string;
  artifact: { createdAt: Date };
};

export function persistedSessionDetail(
  artifactId?: string
): PersistedSessionDetailReadBack;
export function persistedSessionDetail<Extra extends object>(
  artifactId: string,
  extra: Extra
): Extra & PersistedSessionDetailReadBack;
export function persistedSessionDetail(
  artifactId: string = PERSISTED_SESSION_ARTIFACT_ID,
  extra: object = {}
): PersistedSessionDetailReadBack {
  return {
    ...extra,
    artifactId,
    artifact: { createdAt: PERSISTED_SESSION_CREATED_AT },
  };
}

export function buildDefaultAgentSessionMocks(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> & { findUnique: Mock; upsert: Mock; update: Mock } {
  return {
    findUnique: vi.fn().mockResolvedValue(null),
    upsert: vi.fn().mockResolvedValue(persistedSessionDetail()),
    update: vi.fn().mockResolvedValue({}),
    ...overrides,
  };
}

export function withPersistedSessionArtifactId<T extends object>(
  storedRow: T
): T & { artifactId: string } {
  return { artifactId: PERSISTED_SESSION_ARTIFACT_ID, ...storedRow };
}

export function buildSlugCounterMock(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> & { upsert: Mock } {
  return {
    upsert: vi.fn().mockResolvedValue({ currentValue: 1 }),
    ...overrides,
  };
}

export function buildAgentSessionDbMock(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> & { findUnique: Mock; findMany: Mock } {
  return {
    findUnique: vi.fn().mockResolvedValue(null),
    findMany: vi.fn().mockResolvedValue([]),
    groupBy: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    ...withDerivedSessionDetailFindMany(overrides),
  };
}

export function buildRepositoryGroupRow(input: {
  repositoryFullName: string | null;
  sessionCount: number;
  inputTokens: number | bigint;
  outputTokens: number | bigint;
  estimatedCost: number;
  errorCount?: number | null;
}) {
  return {
    repositoryFullName: input.repositoryFullName,
    _count: { _all: input.sessionCount },
    _sum: {
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      estimatedCost: input.estimatedCost,
      errorCount: input.errorCount === undefined ? 0 : input.errorCount,
    },
  };
}

export function buildAttributionLensRecord(input: {
  artifactId: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCost: number;
  branches: unknown[];
}) {
  return {
    artifactId: input.artifactId,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    cacheReadTokens: input.cacheReadTokens,
    cacheWriteTokens: input.cacheWriteTokens,
    estimatedCost: input.estimatedCost,
    artifact: {
      organizationId: "org-1",
      sourceLinks: input.branches,
    },
  };
}

type AttributionFixtureLink = {
  metadata: unknown;
  targetId: string;
  target: Record<string, unknown>;
};

export function attributionReadMocks(
  records: ReturnType<typeof buildAttributionLensRecord>[],
  otherLinks: readonly unknown[] = []
): {
  artifactLinkFindMany: Mock;
  artifactFindMany: Mock;
  answer: (sql: unknown) => unknown[] | null;
  queryRaw: Mock<(sql: unknown) => Promise<unknown>>;
} {
  const links: unknown[] = [];
  const targets = new Map<string, unknown>();
  for (const record of records) {
    for (const link of record.artifact
      .sourceLinks as AttributionFixtureLink[]) {
      links.push({
        sourceId: record.artifactId,
        targetId: link.targetId,
        metadata: link.metadata,
      });
      targets.set(link.targetId, { id: link.targetId, ...link.target });
    }
  }
  const sessionRows = records.map(({ artifact, ...scalars }) => ({
    ...scalars,
    organizationId: artifact.organizationId,
  }));
  const answer = (sql: unknown): unknown[] | null => {
    switch (sessionReadStatementOf(sql)) {
      case SessionReadStatement.AttributionLinks:
        return links;
      case SessionReadStatement.AttributionSessions:
        return sessionRows;
      default:
        return null;
    }
  };
  return {
    artifactLinkFindMany: vi.fn().mockResolvedValue([...otherLinks]),
    artifactFindMany: vi.fn().mockResolvedValue([...targets.values()]),
    answer,
    queryRaw: vi.fn((sql: unknown) => Promise.resolve(answer(sql) ?? [])),
  };
}

export function trustedBranch(
  targetId: string,
  branchName: string,
  prNumber: number,
  loc?: { additions: number; deletions: number }
) {
  return {
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionPr,
      relationTypes: [SessionPrRelationType.Created],
      confidence: 1,
    },
    targetId,
    target: {
      organizationId: "org-1",
      branch: {
        branchName,
        repository: { fullName: "closedloop-ai/closedloop-ai" },
        currentPullRequestDetail: {
          number: prNumber,
          title: `PR ${prNumber}`,
          isCurrent: true,
          lastVerifiedAt: new Date("2026-03-01T12:00:00.000Z"),
          repository: { fullName: "closedloop-ai/closedloop-ai" },
          additions: loc?.additions ?? null,
          deletions: loc?.deletions ?? null,
        },
      },
    },
  };
}

export function staleBranch(
  targetId: string,
  branchName: string,
  prNumber: number
) {
  const branch = trustedBranch(targetId, branchName, prNumber);
  return {
    ...branch,
    target: {
      organizationId: branch.target.organizationId,
      branch: {
        ...branch.target.branch,
        currentPullRequestDetail: {
          ...branch.target.branch.currentPullRequestDetail,
          lastVerifiedAt: null,
        },
      },
    },
  };
}

export function referencedBranch(
  targetId: string,
  branchName: string,
  prNumber: number
) {
  return {
    ...trustedBranch(targetId, branchName, prNumber),
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionPr,
      relationTypes: [SessionPrRelationType.Referenced],
      confidence: 1,
    },
  };
}

export function lowConfidenceBranch(
  targetId: string,
  branchName: string,
  prNumber: number
) {
  return {
    ...trustedBranch(targetId, branchName, prNumber),
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionPr,
      relationTypes: [SessionPrRelationType.Created],
      confidence: 0.25,
    },
  };
}

export function buildDefaultAgentSessionEventMocks(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> & { count: Mock } {
  return {
    count: vi.fn().mockResolvedValue(0),
    ...overrides,
  };
}

export function buildPersistedAgent(
  overrides: Prisma.JsonObject = {}
): Prisma.JsonObject {
  return {
    externalAgentId: "agent-1",
    name: "Existing agent",
    type: "main",
    status: "active",
    subagentType: null,
    currentTool: null,
    startedAt: SESSION_STARTED_AT.toISOString(),
    updatedAt: SESSION_UPDATED_AT.toISOString(),
    endedAt: null,
    awaitingInputSince: null,
    parentExternalAgentId: null,
    metadata: null,
    ...overrides,
  };
}

export function buildPersistedEvent(
  overrides: Partial<AnalyticsSessionRecord["events"][number]> = {}
): AnalyticsSessionRecord["events"][number] {
  return {
    id: "00000000-0000-7000-8000-000000000001",
    agentSessionId: "00000000-0000-7000-8000-00000000000a",
    externalEventId: "event-1",
    agentExternalId: "agent-1",
    eventType: "tool_use",
    toolName: "Read",
    eventCreatedAt: SESSION_STARTED_AT,
    createdAt: SESSION_STARTED_AT,
    ...overrides,
  };
}

export function buildSessionListRecord(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    artifactId: "session-1",
    externalSessionId: "external-session-1",
    harness: "claude",
    cwd: "/tmp/worktree",
    repositoryFullName: "closedloop-ai/closedloop-ai",
    worktreePath: "/tmp/worktree",
    model: "claude-sonnet-4",
    sessionStartedAt: SESSION_STARTED_AT,
    sessionUpdatedAt: SESSION_UPDATED_AT,
    sessionEndedAt: new Date("2026-05-20T17:10:00.000Z"),
    awaitingInputSince: null,
    lastSyncedAt: SESSION_UPDATED_AT,
    inputTokens: 10,
    outputTokens: 5,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCost: 1.25,
    billingMode: null,
    agentCount: 2,
    toolUseCount: 3,
    errorCount: 0,
    sourceLoopId: null,
    computeTarget: {
      id: "target-1",
      machineName: "Ada's MacBook Pro",
      isOnline: true,
      lastSeenAt: SESSION_UPDATED_AT,
      lastAgentSessionSyncAt: SESSION_UPDATED_AT,
      lastAgentSessionSyncAttemptAt: SESSION_UPDATED_AT,
    },
    artifact: {
      organizationId: "org-1",
      name: "Session One",
      status: "completed",
      slug: "SES-1",
      project: {
        id: "project-1",
        name: "Agent Platform",
        slug: "agent-platform",
      },
      sourceLinks: [],
    },
    ...overrides,
  };
}

export function buildSessionDetailRecord(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    ...buildSessionListRecord(),
    origin: "DESKTOP_SYNC",
    state: null,
    branch: null,
    pullRequests: null,
    wallClock: null,
    activeAgent: null,
    waitingUser: null,
    linesAdded: null,
    linesRemoved: null,
    filesChanged: null,
    turns: null,
    steeringEpisodes: null,
    autonomy: null,
    activityBuckets: null,
    sessionSpan: null,
    markers: null,
    throttles: null,
    phases: null,
    phaseIterations: null,
    phaseLoopbacks: null,
    metadata: null,
    tokenUsageByModel: [],
    agents: [],
    events: [],
    tracePhaseSources: null,
    throttleSources: null,
    correctionSources: null,
    tokenEvents: [],
    ...overrides,
  };
}

export function buildAnalyticsProjectAssignmentRecord(
  index: number,
  projectId: string | null = "project-1"
): AnalyticsProjectAssignmentRecord {
  return { id: `session-${index}`, projectId };
}

export function buildAnalyticsProjectSummaryRecord(
  overrides: Partial<AnalyticsProjectSummaryRecord> = {}
): AnalyticsProjectSummaryRecord {
  return {
    id: "project-1",
    name: "Agent Platform",
    slug: "agent-platform",
    ...overrides,
  };
}

export function buildAnalyticsSessionRecord(
  index: number,
  overrides: Partial<Omit<AnalyticsSessionRecord, "estimatedCost">> & {
    estimatedCost?: number | Decimal | null;
  } = {}
): AnalyticsSessionRecord {
  const { estimatedCost, ...rest } = overrides;
  return {
    artifactId: `session-${index}`,
    agents: [],
    events: [],
    inputTokens: 0n,
    outputTokens: 0n,
    ...rest,
    estimatedCost:
      typeof estimatedCost === "number"
        ? new Decimal(estimatedCost)
        : (estimatedCost ?? null),
  };
}

export const SessionReadStatement = {
  AnalyticsPopulationIds: "analyticsPopulationIds",
  AnalyticsProjectAssignments: "analyticsProjectAssignments",
  AttributionLinks: "attributionLinks",
  AttributionSessions: "attributionSessions",
  DeliveryLinkProbe: "deliveryLinkProbe",
  DeliveryMergedPrIds: "deliveryMergedPrIds",
  DeliveryBranchLinks: "deliveryBranchLinks",
} as const;
export type SessionReadStatement =
  (typeof SessionReadStatement)[keyof typeof SessionReadStatement];

const composedSqlSchema = z.object({
  sql: z.string(),
  values: z.array(z.unknown()),
});

export function composedSqlOf(
  sql: unknown
): { sql: string; values: unknown[] } | null {
  const parsed = composedSqlSchema.safeParse(sql);
  return parsed.success ? parsed.data : null;
}

export function sessionReadStatementOf(
  sql: unknown
): SessionReadStatement | null {
  const text = composedSqlOf(sql)?.sql;
  if (text === undefined) {
    return null;
  }
  for (const [marker, statement] of SESSION_READ_MARKERS) {
    if (text.includes(marker)) {
      return statement;
    }
  }
  return null;
}

const SESSION_READ_MARKERS: readonly (readonly [
  string,
  SessionReadStatement,
])[] = [
  [
    'a.project_id AS "projectId"',
    SessionReadStatement.AnalyticsProjectAssignments,
  ],
  ['al.source_id AS "sourceId"', SessionReadStatement.AttributionLinks],
  [
    'a.organization_id AS "organizationId"',
    SessionReadStatement.AttributionSessions,
  ],
  ["ORDER BY sd.artifact_id ASC", SessionReadStatement.AnalyticsPopulationIds],
  [") AS found", SessionReadStatement.DeliveryLinkProbe],
  [
    'al.branch_participation AS "branchParticipation"',
    SessionReadStatement.DeliveryBranchLinks,
  ],
  ["SELECT p.id", SessionReadStatement.DeliveryMergedPrIds],
];

export function deliveryReadAnswers(input: {
  linked: boolean;
  mergedPrIds?: readonly string[];
}): (sql: unknown) => unknown[] | null {
  return (sql) => {
    switch (sessionReadStatementOf(sql)) {
      case SessionReadStatement.DeliveryLinkProbe:
        return [{ found: input.linked }];
      case SessionReadStatement.DeliveryMergedPrIds:
        return (input.mergedPrIds ?? []).map((id) => ({ id }));
      case SessionReadStatement.DeliveryBranchLinks:
        return boundIdArrayOf(sql).map((targetId) => ({
          targetId,
          metadata: { linkKind: SessionArtifactLinkKind.SessionPr },
          branchParticipation: null,
        }));
      default:
        return null;
    }
  };
}

export function boundIdArrayOf(sql: unknown): string[] {
  const value = composedSqlOf(sql)?.values.find((bound) =>
    Array.isArray(bound)
  );
  return Array.isArray(value) ? value.map(String) : [];
}
