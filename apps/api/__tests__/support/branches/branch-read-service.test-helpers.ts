import {
  ArtifactType,
  BranchFileCacheStatus,
  BranchHeadShaSource,
  type BranchPushSource,
} from "@repo/api/src/types/artifact";
import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import {
  ChecksStatus,
  ReviewDecision,
} from "@repo/api/src/types/branch-checks";
import {
  branchCostEvidenceByteBudget,
  branchCostEvidenceFixedRowBytes,
} from "@repo/api/src/types/branch-usage";
import { GitHubPRState } from "@repo/api/src/types/github";
import { type ArtifactSubtype, GitHubInstallationStatus } from "@repo/database";
import { type Mock, vi } from "vitest";
import { z } from "zod";
import { resolveMockPullRequestDetails } from "@/__tests__/fixtures/branch-pull-request-details";
import {
  EMPTY_BRANCH_FILE_CHANGE_TOTALS_FIXTURE,
  seededFileChangeGroups,
  seedRowFileChanges,
} from "@/__tests__/support/branches/branch-file-change-totals.test-helpers";
import { branchServerPageMockRows } from "@/__tests__/support/branches/branch-server-page.test-mocks";
import { withStoredListValues } from "@/__tests__/support/branches/canonical-projection.test-fixtures";
import { mockPullRequestCommentProofRows } from "@/__tests__/support/branches/pull-request-comment-proof.test-mocks";
import type { PersistedBranchActivityAtom } from "@/app/branches/branch-activity-evidence";
import type { BranchDetailArtifactRow } from "@/app/branches/branch-read-service/persisted-row-read";
import type { BranchStoredListValues } from "@/app/branches/branch-read-service/stored-list-values";
import {
  activityAttributionAnswer,
  isActivityAttributionStatement,
} from "./activity-attribution-mock";
import {
  makePushSessionLink as buildPushSessionLink,
  makeSessionLink as buildSessionLink,
  makeSuccessfulReviewSessionLink as buildSuccessfulReviewSessionLink,
} from "./branch-evidence-link.test-fixtures";

export const branchId = "11111111-1111-4111-8111-111111111111";
export const branchIdB = "33333333-3333-4333-8333-333333333333";
export const contributorUserId = "22222222-2222-7222-8222-222222222222";
export const organizationId = "org-1";
export const branchProjectId = "project-1";
export const now = new Date("2026-07-03T05:00:00.000Z");

export type MockReview = {
  githubReviewId: string;
  authorLogin: string;
  authorAvatarUrl: string | null;
  state: ReviewDecision;
  htmlUrl: string | null;
  submittedAt: Date;
};

export type MockPrDetail = {
  id: string;
  branchArtifactId: string;
  repositoryId: string | null;
  repositoryFullName: string | null;
  repository: { fullName: string; githubRepoId: string } | null;
  isCurrent: boolean;
  number: number;
  title: string | null;
  htmlUrl: string;
  body: string;
  prState: GitHubPRState;
  isDraft: boolean;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  fetchMechanism: string | null;
  githubId: string | null;
  reviewDecision: ReviewDecision | null;
  reviews: MockReview[];
  githubCreatedAt: Date | null;
  closedAt: Date | null;
  mergedAt: Date | null;
  mergeCommitSha: string | null;
  headRefName: string | null;
  headRefOid: string | null;
  headRepositoryFullName: string | null;
  authorLogin: string | null;
  lastVerifiedAt: Date | null;
  lastRefreshAttemptAt: Date | null;
};

// module boundary — the inferred `@vitest/spy` Mock type is not nameable in a
export type MockDb = {
  $queryRaw: Mock;
  artifact: { count: Mock; findMany: Mock; findFirst: Mock; updateMany: Mock };
  artifactLink: { findMany: Mock };
  comment: { findMany: Mock };
  branchDetail: { updateMany: Mock; findMany: Mock };
  branchPushContribution: { findMany: Mock };
  externalCommentAuthor: { findMany: Mock };
  branchStatusCheck: { deleteMany: Mock };
  commentThread: { findMany: Mock };
  gitHubCommentProjection: { findMany: Mock };
  gitHubCommentThreadProjection: { findMany: Mock };
  gitHubUserConnection: { findMany: Mock };
  commitDetail: { findMany: Mock };
  oAuthRateLimit: { findUnique: Mock; create: Mock; updateMany: Mock };
  pullRequestDetail: {
    findFirst: Mock;
    findUnique: Mock;
    findMany: Mock;
    updateMany: Mock;
  };
  repositoryDefaultObservationReceipt: { createMany: Mock };
  sessionDetail: { findMany: Mock };
  user: { findMany: Mock };
  agentSessionActivitySegment: { findMany: Mock };
  agentSessionTokenEvent: { findMany: Mock; groupBy: Mock };
  branchFileChange: { groupBy: Mock };
  branchActivityAtom: { findMany: Mock };
  customFieldValue: { findMany: Mock };
};

const branchCandidateRawResponses = new WeakMap<MockDb, unknown[][]>();

export function createMockDb(): MockDb {
  const mockDb: MockDb = {
    $queryRaw: vi.fn(),
    artifact: {
      count: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    artifactLink: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    branchFileChange: {
      groupBy: vi.fn((args: unknown) =>
        seededFileChangeGroups(mockDb.artifact, args)
      ),
    },
    branchActivityAtom: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    comment: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    branchDetail: {
      updateMany: vi.fn(),
      findMany: vi.fn((args: unknown) =>
        divisorLinkEndRows(args, ArtifactType.Branch)
      ),
    },
    branchPushContribution: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    externalCommentAuthor: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    branchStatusCheck: {
      deleteMany: vi.fn(),
    },
    commentThread: {
      findMany: vi.fn(),
    },
    gitHubCommentProjection: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    gitHubCommentThreadProjection: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    gitHubUserConnection: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    commitDetail: {
      findMany: vi.fn(),
    },
    oAuthRateLimit: {
      findUnique: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    pullRequestDetail: {
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn(),
    },
    repositoryDefaultObservationReceipt: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    sessionDetail: {
      findMany: vi.fn((args: unknown) =>
        divisorLinkEndRows(args, ArtifactType.Session)
      ),
    },
    user: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    agentSessionActivitySegment: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    agentSessionTokenEvent: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    customFieldValue: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
  branchCandidateRawResponses.set(mockDb, []);
  mockDb.$queryRaw.mockImplementation((query) =>
    defaultBranchReadQueryRaw(mockDb, query)
  );
  return mockDb;
}

export function mockBranchCandidatePage(
  mockDb: ReturnType<typeof createMockDb>,
  ids: string[],
  total = ids.length,
  activityById: ReadonlyMap<string, PersistedBranchActivityAtom> = new Map()
) {
  queueBranchCandidateRawResponse(
    mockDb,
    ids.length === 0
      ? [mockCandidateSnapshotRow(null, total)]
      : ids.map((id) =>
          mockCandidateSnapshotRow(id, total, activityById.get(id))
        )
  );
}

export function mockBranchCandidateIds(
  mockDb: ReturnType<typeof createMockDb>,
  ids: string[],
  activityById: ReadonlyMap<string, PersistedBranchActivityAtom> = new Map()
) {
  queueBranchCandidateRawResponse(
    mockDb,
    ids.map((id) => mockCandidateSnapshotRow(id, 0, activityById.get(id)))
  );
}

export function makeBaseCurrentPullRequestDetail(): MockPrDetail {
  return {
    id: "pr-detail-1",
    branchArtifactId: branchId,
    repositoryId: "repo-1",
    repositoryFullName: "closedloop-ai/closedloop-ai",
    repository: {
      fullName: "closedloop-ai/closedloop-ai",
      githubRepoId: "gh-repo-1",
    },
    isCurrent: true,
    number: 7,
    title: "PR title",
    htmlUrl: "https://github.com/closedloop-ai/closedloop-ai/pull/7",
    body: "body",
    prState: GitHubPRState.Open,
    isDraft: false,
    additions: null,
    deletions: null,
    changedFiles: null,
    fetchMechanism: null,
    githubId: null,
    reviewDecision: null,
    reviews: [],
    githubCreatedAt: now,
    closedAt: null,
    mergedAt: null,
    mergeCommitSha: null,
    headRefName: "feature",
    headRefOid: "abc",
    headRepositoryFullName: "closedloop-ai/closedloop-ai",
    authorLogin: null,
    lastVerifiedAt: null,
    lastRefreshAttemptAt: null,
  };
}

export function makeCurrentPullRequestDetail(
  overrides: Partial<MockPrDetail> = {}
) {
  return { ...makeBaseCurrentPullRequestDetail(), ...overrides };
}

export function makeReview(overrides: Partial<MockReview> = {}): MockReview {
  return {
    githubReviewId: overrides.githubReviewId ?? "review-1",
    authorLogin: overrides.authorLogin ?? "reviewer",
    authorAvatarUrl: overrides.authorAvatarUrl ?? null,
    state: overrides.state ?? ReviewDecision.Approved,
    htmlUrl: overrides.htmlUrl ?? null,
    submittedAt: overrides.submittedAt ?? now,
  };
}

export function makePersistedBranchActivityAtom(
  overrides: Partial<PersistedBranchActivityAtom> = {}
): PersistedBranchActivityAtom {
  return {
    version: BranchActivityAtomVersion.V1,
    source: BranchActivitySource.GitHead,
    sourceEventId: "activity-1",
    occurredAt: now,
    attributionKind: BranchActivityAttributionKind.Branch,
    pullRequestDetailId: null,
    completeness: BranchActivityEvidenceCompleteness.Complete,
    ...overrides,
  };
}

export function makeBranchRow(
  overrides: {
    id?: string;
    branchName?: string;
    currentPullRequestDetail?: MockPrDetail | null;
    fileChanges?: {
      additions: number | null;
      deletions: number | null;
      path: string;
    }[];
    fileCacheCapped?: boolean;
    fileCacheFileCount?: number;
    fileCacheStatus?: BranchFileCacheStatus;
    firstPushedAt?: Date | null;
    activityAtoms?: PersistedBranchActivityAtom[];
    linkedSessionActivityAt?: Date | null;
    headSha?: string | null;
    fileCacheHeadSha?: string | null;
    headShaSource?: BranchHeadShaSource | null;
    headShaObservedAt?: Date | null;
    checksStatus?: ChecksStatus;
    checksDetailTotalCount?: number;
    checksDetailHeadSha?: string | null;
    checksDetailProviderState?: string | null;
    checksDetailUpdatedAt?: Date | null;
    statusChecks?: {
      providerKey: string;
      headSha: string;
      kind: string;
      name: string;
      status: string | null;
      conclusion: string | null;
      targetUrl: string | null;
      position: number;
    }[];
    lastSyncCompletedAt?: Date | null;
    pullRequestDetails?: MockPrDetail[];
    pushSource?: BranchPushSource | null;
    repositoryId?: string | null;
    repositoryFullName?: string;
    repositoryRemovedAt?: Date | null;
    organizationId?: string;
    projectId?: string | null;
    status?: string;
    syncStatus?: string;
    tagArtifacts?: {
      tag: {
        id: string;
        name: string;
        color: string;
        organizationId: string;
      };
    }[];
    targetLinks?: Array<{
      id: string;
      createdAt: Date;
      source: {
        id: string;
        type: ArtifactType;
        subtype: ArtifactSubtype | null;
        name: string;
        slug: string | null;
        externalUrl: string | null;
      };
    }>;
    slug?: string | null;
    updatedAt?: Date;
    dueDate?: Date | null;
    assignee?: BranchDetailArtifactRow["assignee"];
    createdBy?: BranchDetailArtifactRow["createdBy"];
    project?: BranchDetailArtifactRow["project"];
    storedListValues?: Partial<BranchStoredListValues>;
  } = {}
): BranchDetailArtifactRow & { branch: BranchStoredListValues } {
  const id = overrides.id ?? branchId;
  const resolvedHeadSha =
    "headSha" in overrides ? (overrides.headSha ?? null) : "abc";
  const repositoryId =
    "repositoryId" in overrides ? (overrides.repositoryId ?? null) : "repo-1";
  const repositoryFullName =
    overrides.repositoryFullName ?? "closedloop-ai/closedloop-ai";
  const currentPullRequestDetail =
    "currentPullRequestDetail" in overrides
      ? (overrides.currentPullRequestDetail ?? null)
      : makeCurrentPullRequestDetail({
          branchArtifactId: id,
          repositoryId,
          repository: repositoryId
            ? {
                fullName: repositoryFullName,
                githubRepoId: "gh-repo-1",
              }
            : null,
          repositoryFullName,
        });
  const pullRequestDetails = resolveMockPullRequestDetails(
    overrides,
    currentPullRequestDetail
  );
  const row = {
    id,
    organizationId: overrides.organizationId ?? organizationId,
    projectId:
      "projectId" in overrides
        ? (overrides.projectId ?? null)
        : branchProjectId,
    name: "feature",
    status: overrides.status ?? GitHubPRState.Open,
    priority: null,
    _count: { pullRequestDetails: pullRequestDetails.length },
    externalUrl: null,
    createdAt: now,
    tagArtifacts: overrides.tagArtifacts ?? [],
    targetLinks: overrides.targetLinks ?? [],
    slug: overrides.slug ?? null,
    updatedAt: overrides.updatedAt ?? now,
    dueDate: overrides.dueDate ?? null,
    assigneeId: overrides.assignee?.id ?? null,
    assignee: overrides.assignee ?? null,
    createdBy: overrides.createdBy ?? null,
    project: overrides.project ?? null,
    branch: {
      artifactId: id,
      repositoryId,
      repositoryFullName,
      branchName: overrides.branchName ?? "feature",
      baseBranch: "main",
      deletedAt: null,
      headSha: resolvedHeadSha,
      fileCacheHeadSha:
        "fileCacheHeadSha" in overrides
          ? (overrides.fileCacheHeadSha ?? null)
          : resolvedHeadSha,
      headShaSource:
        "headShaSource" in overrides
          ? (overrides.headShaSource ?? null)
          : BranchHeadShaSource.PushWebhook,
      headShaObservedAt:
        "headShaObservedAt" in overrides
          ? (overrides.headShaObservedAt ?? null)
          : now,
      firstPushedAt:
        "firstPushedAt" in overrides ? (overrides.firstPushedAt ?? null) : null,
      pushSource:
        "pushSource" in overrides ? (overrides.pushSource ?? null) : null,
      activityAtoms: overrides.activityAtoms ?? [],
      linkedSessionActivityAt: overrides.linkedSessionActivityAt ?? null,
      syncStatus: overrides.syncStatus ?? "idle",
      lastSyncStartedAt: null,
      lastSyncCompletedAt: overrides.lastSyncCompletedAt ?? null,
      lastSyncErrorCode: null,
      checksStatus: overrides.checksStatus ?? ChecksStatus.Unknown,
      checksDetailTotalCount: overrides.checksDetailTotalCount ?? 0,
      checksDetailHeadSha: overrides.checksDetailHeadSha ?? null,
      checksDetailTruncated: false,
      checksDetailProviderState: overrides.checksDetailProviderState ?? null,
      checksDetailUnavailableReason: null,
      checksDetailUpdatedAt: overrides.checksDetailUpdatedAt ?? null,
      statusChecks: overrides.statusChecks ?? [],
      repository: repositoryId
        ? {
            id: repositoryId,
            fullName: repositoryFullName,
            githubRepoId: "gh-repo-1",
            name: "closedloop-ai",
            owner: "closedloop-ai",
            removedAt: overrides.repositoryRemovedAt ?? null,
            installation: {
              organizationId,
              installationId: "installation-1",
              status: GitHubInstallationStatus.ACTIVE,
            },
          }
        : null,
      currentPullRequestDetail,
      fileCacheCapped: overrides.fileCacheCapped ?? false,
      fileCacheStatus:
        overrides.fileCacheStatus ?? BranchFileCacheStatus.Absent,
      fileCacheFileCount: overrides.fileCacheFileCount ?? 0,
      fileChangeTotals: EMPTY_BRANCH_FILE_CHANGE_TOTALS_FIXTURE,
    },
    pullRequestDetails,
  };
  seedRowFileChanges(row, overrides.fileChanges ?? []);
  return withStoredListValues(row, overrides);
}
export function makeSessionLink(...args: Parameters<typeof buildSessionLink>) {
  return buildSessionLink(...args);
}

export function makeOrphanSessionLink(targetId: string) {
  return {
    targetId,
    sourceId: `${targetId}-orphan`,
    branchParticipation: null,
    metadata: null,
    source: { session: null },
  };
}

export function makeTokenEvent(
  agentSessionId: string,
  eventCreatedAt: Date | null,
  overrides: {
    inputTokens?: number | bigint;
    outputTokens?: number | bigint;
    cacheReadTokens?: number | bigint;
    cacheWriteTokens?: number | bigint;
    estimatedCost?: string | number;
    sourceIdentity?: unknown;
  } = {}
) {
  return {
    agentSessionId,
    eventCreatedAt,
    inputTokens: overrides.inputTokens ?? 0n,
    outputTokens: overrides.outputTokens ?? 0n,
    cacheReadTokens: overrides.cacheReadTokens ?? 0n,
    cacheWriteTokens: overrides.cacheWriteTokens ?? 0n,
    estimatedCost: {
      toString: () => String(overrides.estimatedCost ?? "0"),
    },
    sourceIdentity: overrides.sourceIdentity ?? null,
    costCompleteness: null,
    costCompletenessReason: null,
    subscriptionEquivalentCost: null,
    apiEstimatedCost: null,
  };
}

export function mockTokenEvents(
  mockDb: ReturnType<typeof createMockDb>,
  events: ReturnType<typeof makeTokenEvent>[]
) {
  mockDb.$queryRaw.mockImplementation((query) => {
    const sql = renderSql(query);
    const isActivityAttribution = isActivityAttributionStatement(sql);
    if (
      !(
        sql.includes("WITH requested_sessions AS MATERIALIZED") ||
        sql.includes("WITH evidence_size AS MATERIALIZED") ||
        isActivityAttribution
      )
    ) {
      return Promise.resolve([mockCandidateSnapshotRow(branchId)]);
    }
    const values = collectSqlValues(query);
    const wanted = values.filter(
      (value): value is string =>
        typeof value === "string" &&
        events.some((event) => event.agentSessionId === value)
    );
    const dates = values.filter(
      (value): value is Date => value instanceof Date
    );
    const eventCreatedAt = {
      ...(sql.includes("event.event_created_at >=") ? { gte: dates[0] } : {}),
      ...(sql.includes("event.event_created_at <=")
        ? { lte: dates.at(-1) }
        : {}),
    };
    const filtered = filterMockTokenEvents(events, {
      where: {
        agentSessionId: { in: wanted },
        ...(dates.length === 0 ? {} : { eventCreatedAt }),
      },
    });
    if (isActivityAttribution) {
      return activityAttributionAnswer(mockDb, values, filtered);
    }
    if (sql.includes("WITH requested_sessions AS MATERIALIZED")) {
      return Promise.resolve(aggregateMockTokenEventRows(filtered));
    }
    const retainedBytes = filtered.reduce(
      (total, event) =>
        total +
        Buffer.byteLength(JSON.stringify(event.sourceIdentity ?? null)) +
        branchCostEvidenceFixedRowBytes,
      0
    );
    if (retainedBytes > branchCostEvidenceByteBudget) {
      return Promise.resolve([
        mockCloudEvidenceMetadataRow(filtered.length, retainedBytes),
      ]);
    }
    if (filtered.length === 0) {
      return Promise.resolve([mockCloudEvidenceMetadataRow(0, 0)]);
    }
    return Promise.resolve(
      filtered.map((event, index) => ({
        id: `mock-event-${index}`,
        ...event,
        evidenceBytes: branchCostEvidenceFixedRowBytes,
        evidenceCount: filtered.length,
        retainedBytes,
      }))
    );
  });
  mockDb.agentSessionTokenEvent.groupBy.mockImplementation((args) => {
    const filtered = filterMockTokenEvents(events, args);
    return Promise.resolve(aggregateMockTokenEventRows(filtered));
  });
}

function aggregateMockTokenEventRows(
  filtered: ReturnType<typeof makeTokenEvent>[]
) {
  const bySession = new Map<string, typeof filtered>();
  for (const event of filtered) {
    const rows = bySession.get(event.agentSessionId) ?? [];
    rows.push(event);
    bySession.set(event.agentSessionId, rows);
  }
  return [...bySession].map(([agentSessionId, rows]) => ({
    agentSessionId,
    _count: { _all: rows.length, estimatedCost: rows.length },
    _sum: {
      inputTokens: sumMockTokens(rows, "inputTokens"),
      outputTokens: sumMockTokens(rows, "outputTokens"),
      cacheReadTokens: sumMockTokens(rows, "cacheReadTokens"),
      cacheWriteTokens: sumMockTokens(rows, "cacheWriteTokens"),
      estimatedCost: rows.reduce(
        (total, row) => total + Number(row.estimatedCost.toString()),
        0
      ),
    },
    _min: {
      inputTokens: minMockTokens(rows, "inputTokens"),
      outputTokens: minMockTokens(rows, "outputTokens"),
      cacheReadTokens: minMockTokens(rows, "cacheReadTokens"),
      cacheWriteTokens: minMockTokens(rows, "cacheWriteTokens"),
      estimatedCost: Math.min(
        ...rows.map((row) => Number(row.estimatedCost.toString()))
      ),
    },
    sumInputTokens: sumMockTokens(rows, "inputTokens"),
    sumOutputTokens: sumMockTokens(rows, "outputTokens"),
    sumCacheReadTokens: sumMockTokens(rows, "cacheReadTokens"),
    sumCacheWriteTokens: sumMockTokens(rows, "cacheWriteTokens"),
    sumEstimatedCost: rows.reduce(
      (total, row) => total + Number(row.estimatedCost.toString()),
      0
    ),
    minInputTokens: minMockTokens(rows, "inputTokens"),
    minOutputTokens: minMockTokens(rows, "outputTokens"),
    minCacheReadTokens: minMockTokens(rows, "cacheReadTokens"),
    minCacheWriteTokens: minMockTokens(rows, "cacheWriteTokens"),
    minEstimatedCost: Math.min(
      ...rows.map((row) => Number(row.estimatedCost.toString()))
    ),
    estimatedCostCount: rows.length,
    eventCount: rows.length,
  }));
}

function queueBranchCandidateRawResponse(
  mockDb: ReturnType<typeof createMockDb>,
  rows: unknown[]
) {
  branchCandidateRawResponses.get(mockDb)?.push(rows);
}

function defaultBranchReadQueryRaw(
  mockDb: ReturnType<typeof createMockDb>,
  query: unknown
) {
  const sql = renderSql(query);
  if (isActivityAttributionStatement(sql)) {
    return activityAttributionAnswer(mockDb, collectSqlValues(query));
  }
  if (sql.includes("WITH requested_sessions AS MATERIALIZED")) {
    return Promise.resolve([]);
  }
  if (sql.includes("WITH evidence_size AS MATERIALIZED")) {
    return Promise.resolve([mockCloudEvidenceMetadataRow(0, 0)]);
  }
  if (sql.includes("facet_values AS (")) {
    return Promise.resolve(
      branchServerPageMockRows(branchCandidateRawResponses.get(mockDb)?.[0])
    );
  }
  const proofRows = mockPullRequestCommentProofRows(
    sql,
    collectSqlValues(query)
  );
  if (proofRows) {
    return Promise.resolve(proofRows);
  }
  if (sql.includes("direct_comments AS (")) {
    return Promise.resolve([]);
  }
  if (isBranchCandidateRawQuery(sql)) {
    const queued = branchCandidateRawResponses.get(mockDb)?.shift();
    return Promise.resolve(queued ?? [mockCandidateSnapshotRow(branchId)]);
  }
  return Promise.resolve([mockCandidateSnapshotRow(branchId)]);
}

function isBranchCandidateRawQuery(sql: string): boolean {
  return sql.includes("branch_detail b");
}

function mockCloudEvidenceMetadataRow(
  evidenceCount: number,
  retainedBytes: number
) {
  return {
    id: null,
    agentSessionId: null,
    eventCreatedAt: null,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    estimatedCost: null,
    sourceIdentity: null,
    costCompleteness: null,
    costCompletenessReason: null,
    subscriptionEquivalentCost: null,
    apiEstimatedCost: null,
    evidenceBytes: null,
    evidenceCount,
    retainedBytes,
  };
}

function filterMockTokenEvents(
  events: ReturnType<typeof makeTokenEvent>[],
  args?: {
    where?: {
      agentSessionId?: { in?: string[] };
      eventCreatedAt?: { gte?: Date; lte?: Date };
    };
  }
) {
  const wanted = args?.where?.agentSessionId?.in;
  const window = args?.where?.eventCreatedAt;
  return events.filter((event) => {
    if (wanted && !wanted.includes(event.agentSessionId)) {
      return false;
    }
    if (!event.eventCreatedAt) {
      return window === undefined;
    }
    if (window?.gte && event.eventCreatedAt < window.gte) {
      return false;
    }
    return !(window?.lte && event.eventCreatedAt > window.lte);
  });
}

function sumMockTokens(
  rows: ReturnType<typeof makeTokenEvent>[],
  field: "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens"
): bigint {
  return rows.reduce((total, row) => total + BigInt(row[field]), 0n);
}

function minMockTokens(
  rows: ReturnType<typeof makeTokenEvent>[],
  field: "inputTokens" | "outputTokens" | "cacheReadTokens" | "cacheWriteTokens"
): bigint {
  return (
    rows.reduce<bigint | undefined>((minimum, row) => {
      const value = BigInt(row[field]);
      return minimum === undefined || value < minimum ? value : minimum;
    }, undefined) ?? 0n
  );
}

type MockSql = {
  separator?: string;
  strings: readonly string[];
  values?: readonly unknown[];
};

export function branchCandidateSql(
  mockDb: ReturnType<typeof createMockDb>
): string {
  return mockDb.$queryRaw.mock.calls
    .map((call) => renderSql(call[0]))
    .join("\n");
}

export function renderSql(value: unknown): string {
  if (!isMockSql(value)) {
    return String(value);
  }
  if (value.separator !== undefined) {
    return (value.values ?? [])
      .map((item) => renderSql(item))
      .join(value.separator);
  }
  return value.strings
    .map((sqlPart, index) => {
      const nested = value.values?.[index];
      return nested === undefined ? sqlPart : `${sqlPart}${renderSql(nested)}`;
    })
    .join("");
}

export function normalizeRenderedSql(value: unknown): string {
  return renderSql(value).replaceAll(SQL_WHITESPACE_RUN, " ").trim();
}

export function collectSqlValues(value: unknown): unknown[] {
  if (!isMockSql(value)) {
    return [value];
  }
  return (value.values ?? []).flatMap((item) => collectSqlValues(item));
}

function isMockSql(value: unknown): value is MockSql {
  return (
    typeof value === "object" &&
    value !== null &&
    "strings" in value &&
    Array.isArray((value as { strings?: unknown }).strings)
  );
}

export function mockCandidateSnapshotRow(
  id: string | null,
  total = 0,
  activity?: PersistedBranchActivityAtom,
  productEligible = true
) {
  return {
    id,
    productEligible,
    repositorySortKey: id === null ? null : "closedloop-ai/closedloop-ai",
    branchSortKey: id === null ? null : "feature",
    lastActivityAt: activity?.occurredAt ?? null,
    atomVersion: activity?.version ?? null,
    atomSource: activity?.source ?? null,
    atomSourceEventId: activity?.sourceEventId ?? null,
    atomOccurredAt: activity?.occurredAt ?? null,
    atomActivityKind: null,
    atomAttributionKind: activity?.attributionKind ?? null,
    atomPullRequestDetailId: activity?.pullRequestDetailId ?? null,
    atomCompleteness: activity?.completeness ?? null,
    atomCreatedAt: activity?.occurredAt ?? null,
    count: BigInt(total),
    retainedUnavailableCount: 0n,
  };
}

export function mockDetailCandidateSnapshots(
  mockDb: ReturnType<typeof createMockDb>,
  globalEligibleBranchIds: string[]
) {
  mockBranchCandidateIds(mockDb, [branchId]);
  mockBranchCandidateIds(mockDb, [branchId]);
  mockBranchCandidateIds(mockDb, [branchId]);
  mockBranchCandidateIds(mockDb, globalEligibleBranchIds);
}
export function makeSuccessfulReviewSessionLink(
  ...args: Parameters<typeof buildSuccessfulReviewSessionLink>
) {
  return buildSuccessfulReviewSessionLink(...args);
}

export function makePushSessionLink(
  ...args: Parameters<typeof buildPushSessionLink>
) {
  return buildPushSessionLink(...args);
}

const SQL_WHITESPACE_RUN = /\s+/g;

const divisorLinkEndReadSchema = z.object({
  where: z.object({ artifactId: z.object({ in: z.array(z.string()) }) }),
  select: z.object({
    artifact: z.object({
      select: z.object({
        organizationId: z.literal(true),
        type: z.literal(true),
      }),
    }),
  }),
});

function divisorLinkEndRows(args: unknown, type: ArtifactType) {
  const read = divisorLinkEndReadSchema.safeParse(args);
  if (!read.success) {
    return Promise.resolve([]);
  }
  return Promise.resolve(
    read.data.where.artifactId.in.map((artifactId) => ({
      artifactId,
      canonicalCopyId: null,
      artifact: { organizationId, type },
    }))
  );
}
