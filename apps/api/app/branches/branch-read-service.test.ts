import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  SessionPrLinkAudience,
  sessionPrLinkKindWhere,
} from "@/lib/session-pr-links";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({
    ChecksStatus: { UNKNOWN: "UNKNOWN" },
  });
});

const sessionDetailReadMocks = vi.hoisted(() => ({
  readAgentSessionDetailInputs: vi.fn(),
  projectAgentSessionDetail: vi.fn(),
}));

vi.mock("@/app/agent-sessions/service/session-detail-read", () => ({
  readAgentSessionDetailInputs:
    sessionDetailReadMocks.readAgentSessionDetailInputs,
  projectAgentSessionDetail: sessionDetailReadMocks.projectAgentSessionDetail,
}));

import { BranchHeadShaSource } from "@repo/api/src/types/artifact";
import {
  BRANCH_CONTRIBUTOR_USER_ID_PARAM,
  BranchDataState,
  BranchKpiState,
  BranchLifecycleBoundaryKind,
  BranchLifecyclePhase,
  BranchLinkedArtifactEvidenceKind,
  BranchParticipationKind,
  BranchStatus,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import { BranchAssociatedPullRequestCompletenessState } from "@repo/api/src/types/branch-associated-pull-request";
import { ReviewDecision } from "@repo/api/src/types/branch-checks";
import {
  BranchPhaseAttributionCompleteness,
  BranchPhaseAttributionCompletenessReason,
  BranchVisibleLifecyclePhase,
} from "@repo/api/src/types/branch-phase-attribution";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  ArtifactRefRelation,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { ArtifactType } from "@repo/database";
import { rollupBranchActivity } from "@repo/lib/branches/activity-rollup";
import {
  mockActivityAttributionEvents,
  tokenEventStatements,
} from "@/__tests__/support/branches/activity-attribution-mock";
import {
  branchCandidateSql,
  branchId,
  branchProjectId,
  collectSqlValues,
  contributorUserId,
  createMockDb,
  makeBranchRow,
  makeCurrentPullRequestDetail,
  makeReview,
  makeSessionLink,
  makeSuccessfulReviewSessionLink,
  mockBranchCandidateIds,
  mockBranchCandidatePage,
  mockCandidateSnapshotRow,
  mockDetailCandidateSnapshots,
  now,
  organizationId,
  renderSql,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import { mockWithDbCall, mockWithDbTx } from "../../__tests__/utils/db-helpers";
import { branchListQuerySchema } from "./branch-list-query";
import { branchReadService } from "./branch-read-service";

const ROLE_ATTRIBUTION_PATTERN = /role|author|reviewer/i;
const OLD_BRANCH_CANDIDATE_PAGE_LIMIT_PATTERN = /\bLIMIT\s+500\b/;

describe("branchReadService", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now });
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
    return () => vi.useRealTimers();
  });

  it("lists org-scoped branches and double-scopes session links", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      {
        targetId: branchId,
        sourceId: "session-artifact-1",
        source: {
          session: {
            artifactId: "session-artifact-1",
            externalSessionId: "session-1",
            harness: "codex",
            sessionStartedAt: now,
            sessionEndedAt: null,
            estimatedCost: { toString: () => "1.25" },
            inputTokens: 10n,
            outputTokens: 20n,
            cacheReadTokens: 30n,
            cacheWriteTokens: 40n,
          },
        },
      },
    ]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      repository: ["closedloop-ai/closedloop-ai"],
      status: ["open"],
    });

    expect(branchCandidateSql(mockDb)).toContain(
      "prd.branch_artifact_id = a.id"
    );
    expect(mockDb.artifact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          branch: { isNot: null },
          id: { in: [branchId] },
          organizationId,
          type: ArtifactType.BRANCH,
        },
      })
    );
    expect(mockDb.artifactLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId,
          targetId: { in: [branchId] },
          AND: expect.arrayContaining([
            {
              OR: expect.arrayContaining([
                sessionPrLinkKindWhere(SessionPrLinkAudience.Metric),
                {
                  metadata: {
                    path: ["linkKind"],
                    equals: SessionArtifactLinkKind.SessionBranch,
                  },
                },
              ]),
            },
            {
              OR: expect.arrayContaining([
                { branchParticipation: BranchParticipationKind.Wrote },
                { branchParticipation: null },
              ]),
            },
          ]),
          source: {
            organizationId,
            session: { isNot: null },
            type: ArtifactType.SESSION,
          },
          target: { organizationId, type: ArtifactType.BRANCH },
        }),
      })
    );
    expect(response.items[0]).toMatchObject({
      id: branchId,
      dataState: BranchDataState.Ready,
      estimatedCostUsd: 1.25,
      projectId: branchProjectId,
      sessionIds: ["session-artifact-1"],
      canonicalLastActiveAt: expect.any(Object),
    });
  });

  it("omits metadata-reviewed legacy links from default list usage", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(
        branchId,
        "review-session",
        "1.25",
        "reviewer-user",
        reviewedBranchMetadata()
      ),
    ]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      repository: ["closedloop-ai/closedloop-ai"],
      status: ["open"],
    });

    expect(response.items[0]).toMatchObject({
      id: branchId,
      estimatedCostUsd: null,
      sessionIds: [],
    });
  });

  it("dedups repeated session ids per branch without a linear scan", async () => {
    const sessionLink = {
      targetId: branchId,
      sourceId: "session-artifact-1",
      source: {
        session: {
          artifactId: "session-artifact-1",
          externalSessionId: "session-1",
          harness: "codex",
          sessionStartedAt: now,
          sessionEndedAt: null,
          estimatedCost: { toString: () => "1.25" },
          inputTokens: 10n,
          outputTokens: 20n,
          cacheReadTokens: 30n,
          cacheWriteTokens: 40n,
        },
      },
    };
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue([sessionLink, sessionLink]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 50,
      offset: 0,
      repository: ["closedloop-ai/closedloop-ai"],
      status: ["open"],
    });

    expect(response.items[0]).toMatchObject({
      id: branchId,
      sessionIds: ["session-artifact-1"],
    });
  });

  it("rolls up sessions of every role and contributor without drop or double-count", async () => {
    const attributedSessions = [
      { sessionId: "session-impl", role: "implementation", author: "alice" },
      { sessionId: "session-review", role: "code-review", author: "bob" },
      { sessionId: "session-vqa", role: "vqa", author: "alice" },
      { sessionId: "session-rework", role: "rework", author: "bob" },
    ];
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([makeBranchRow()]);
    mockDb.artifactLink.findMany.mockResolvedValue(
      attributedSessions.map((session) => ({
        targetId: branchId,
        sourceId: session.sessionId,
        source: {
          session: {
            artifactId: session.sessionId,
            externalSessionId: session.sessionId,
            harness: "codex",
            sessionStartedAt: now,
            sessionEndedAt: null,
            estimatedCost: { toString: () => "1.25" },
            inputTokens: 10n,
            outputTokens: 20n,
            cacheReadTokens: 30n,
            cacheWriteTokens: 40n,
          },
        },
      }))
    );

    const response = await branchReadService.getBranchUsage(organizationId, {
      limit: 50,
      offset: 0,
    });

    expect(response.totalEstimatedCost).toBeCloseTo(5, 10);
    expect(response.totalInputTokens).toBe(40);
    expect(response.totalOutputTokens).toBe(80);
    expect(response.totalCacheReadTokens).toBe(120);
    expect(response.totalCacheWriteTokens).toBe(160);

    const linkWhere =
      mockDb.artifactLink.findMany.mock.calls.at(-1)?.[0]?.where;
    expect(linkWhere).toMatchObject({
      AND: expect.arrayContaining([
        {
          OR: expect.arrayContaining([
            sessionPrLinkKindWhere(SessionPrLinkAudience.Metric),
            {
              metadata: {
                path: ["linkKind"],
                equals: SessionArtifactLinkKind.SessionBranch,
              },
            },
          ]),
        },
        {
          OR: expect.arrayContaining([
            { branchParticipation: BranchParticipationKind.Wrote },
            { branchParticipation: null },
          ]),
        },
      ]),
    });
    expect(JSON.stringify(linkWhere)).not.toMatch(ROLE_ATTRIBUTION_PATTERN);
  });

  it("accepts shared branch query keys and rejects unsupported statuses", () => {
    expect(
      branchListQuerySchema.parse({
        endDate: "2026-07-03T23:59:59.000Z",
        projectId: "project-1",
        repo: "closedloop-ai/closedloop-ai",
        search: "feature",
        startDate: "2026-07-03T00:00:00.000Z",
        status: BranchStatus.Open,
        [BRANCH_CONTRIBUTOR_USER_ID_PARAM]: contributorUserId,
      })
    ).toMatchObject({
      contributorUserId,
      endDate: new Date("2026-07-03T23:59:59.000Z"),
      projectId: ["project-1"],
      repo: ["closedloop-ai/closedloop-ai"],
      search: "feature",
      startDate: new Date("2026-07-03T00:00:00.000Z"),
      status: [BranchStatus.Open],
    });
    expect(
      branchListQuerySchema.safeParse({ status: BranchStatus.Blocked }).success
    ).toBe(false);
    expect(
      branchListQuerySchema.safeParse({
        [BRANCH_CONTRIBUTOR_USER_ID_PARAM]: "user-1",
      }).success
    ).toBe(false);
  });

  it("rejects branch list filters that are not implemented by branch predicates", () => {
    expect(branchListQuerySchema.safeParse({ owner: "alice" }).success).toBe(
      false
    );
    expect(branchListQuerySchema.safeParse({ userId: "user-1" }).success).toBe(
      false
    );
    expect(branchListQuerySchema.safeParse({ teamId: "team-1" }).success).toBe(
      false
    );
  });

  it("filters search and date windows through supported scoped branch predicates", async () => {
    mockDb.artifact.findMany.mockResolvedValue([]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
      search: "branches-api",
      startDate: new Date("2026-07-01T00:00:00.000Z"),
      endDate: new Date("2026-07-03T00:00:00.000Z"),
    });

    const sql = branchCandidateSql(mockDb);
    expect(sql).toContain("b.last_activity_at IS NULL");
    expect(sql).toContain("b.last_activity_at >=");
    expect(sql).toContain("b.last_activity_at <=");
    expect(sql).not.toContain("COALESCE(b.last_activity_at, a.created_at)");
    expect(sql).toContain("DESC NULLS LAST");
    expect(sql).toContain(".title ILIKE");
    expect(sql).toContain(".id = b.list_pull_request_detail_id");
    expect(sql).not.toContain("is_current");
  });

  it("applies project filters to branch list predicates", async () => {
    mockDb.artifact.findMany.mockResolvedValue([]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
      projectId: ["project-1", "project-2"],
    });

    expect(branchCandidateSql(mockDb)).toContain("a.project_id IN");
  });

  it("filters contributor branches through active-write participation links", async () => {
    mockDb.artifact.findMany.mockResolvedValue([]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
      contributorUserId,
    });

    const sql = branchCandidateSql(mockDb);
    expect(sql).toContain("FROM artifact_links al");
    expect(sql).toContain("session_detail sd");
    expect(sql).toContain("al.branch_participation");
    expect(sql).toContain("branchParticipation");
    expect(sql).toContain("branchLifecycleEvents");
    expect(sql).toContain("relationTypes");
    expect(branchCandidateValues(mockDb)).toEqual(
      expect.arrayContaining([
        contributorUserId,
        BranchParticipationKind.Wrote,
        BranchParticipationKind.Reviewed,
        SessionPrRelationType.Created,
        SessionPrRelationType.Reviewed,
        ArtifactRefRelation.Created,
        ArtifactRefRelation.Output,
        BranchLifecycleBoundaryKind.ReviewFeedback,
      ])
    );
  });

  it("filters draft status through the same PR draft field used by row mapping", async () => {
    mockDb.artifact.findMany.mockResolvedValue([]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
      status: [BranchStatus.Draft],
    });

    const sql = branchCandidateSql(mockDb);
    expect(sql).toContain("pr.is_draft = TRUE");
    expect(sql).toContain("pr.id =");
    expect(sql).not.toContain("is_current");
  });

  it("unions repeated status filters using emitted BranchRow status semantics", async () => {
    mockDb.artifact.findMany.mockResolvedValue([]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
      status: [BranchStatus.Draft, BranchStatus.Open],
    });

    const sql = branchCandidateSql(mockDb);
    expect(sql).toContain(" OR ");
    expect(sql).toContain("pr.is_draft = TRUE");
    expect(sql).toContain("pr.pr_state NOT IN");
  });

  it("filters merged status from connected PR evidence before stale artifact status", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        status: GitHubPRState.Open,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          prState: GitHubPRState.Merged,
          mergedAt: now,
        }),
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
      status: [BranchStatus.Merged],
    });

    const sql = branchCandidateSql(mockDb);
    expect(sql).toContain("pr.pr_state =");
    expect(sql).toContain("pr.merged_at IS NOT NULL");
    expect(response.items[0]?.status).toBe(BranchStatus.Merged);
  });

  it("treats connected non-merged PR evidence as open when artifact status is stale merged", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        status: GitHubPRState.Merged,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          prState: GitHubPRState.Open,
          mergedAt: null,
        }),
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
      status: [BranchStatus.Open],
    });

    expect(response.items[0]?.status).toBe(BranchStatus.Open);
  });

  it("treats connected closed PR evidence as closed when artifact status is stale open", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        status: GitHubPRState.Open,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          prState: GitHubPRState.Closed,
          closedAt: now,
          mergedAt: null,
        }),
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
      status: [BranchStatus.Closed],
    });

    const sql = branchCandidateSql(mockDb);
    expect(sql).toContain("pr.pr_state =");
    expect(sql).toContain("pr.merged_at IS NULL");
    expect(response.items[0]?.status).toBe(BranchStatus.Closed);
  });

  it("keeps stale artifact-closed rows in the closed filter when PR evidence is open", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        status: GitHubPRState.Closed,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          prState: GitHubPRState.Open,
          mergedAt: null,
        }),
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
      status: [BranchStatus.Closed],
    });

    expect(response.items[0]?.status).toBe(BranchStatus.Closed);
  });

  it("emits initial-load data states for list and detail DTOs", async () => {
    const awaitingSyncBranchId = "22222222-2222-4222-8222-222222222222";
    const noSessionsBranchId = "33333333-3333-4333-8333-333333333333";
    mockBranchCandidatePage(mockDb, [
      branchId,
      awaitingSyncBranchId,
      noSessionsBranchId,
    ]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        id: branchId,
        currentPullRequestDetail: null,
        headSha: null,
        headShaSource: null,
      }),
      makeBranchRow({
        id: awaitingSyncBranchId,
        syncStatus: "syncing",
        lastSyncCompletedAt: null,
      }),
      makeBranchRow({
        id: noSessionsBranchId,
      }),
    ]);
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({
        id: noSessionsBranchId,
      })
    );
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const listResponse = await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
    });
    const detailResponse = await branchReadService.getBranchDetail(
      organizationId,
      noSessionsBranchId
    );

    expect(listResponse.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: awaitingSyncBranchId,
          dataState: BranchDataState.AwaitingSync,
        }),
        expect.objectContaining({
          id: noSessionsBranchId,
          dataState: BranchDataState.NoSessions,
        }),
      ])
    );
    expect(detailResponse).toMatchObject({
      id: noSessionsBranchId,
      dataState: BranchDataState.NoSessions,
    });
  });

  it("surfaces the persisted PR createdAt as openedAt on the branch detail", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          githubCreatedAt: new Date("2026-07-03T04:00:00.000Z"),
          mergedAt: new Date("2026-07-03T09:13:00.000Z"),
        }),
      })
    );
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.openedAt).toBe("2026-07-03T04:00:00.000Z");
    expect(detail?.mergedAt).toBe("2026-07-03T09:13:00.000Z");
  });

  it("backfills detail LOC from the merged PR diff stats when the file cache is un-enriched", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({
        status: GitHubPRState.Merged,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          prState: GitHubPRState.Merged,
          mergedAt: new Date("2026-07-03T09:13:00.000Z"),
          additions: 35,
          deletions: 7,
          changedFiles: 4,
        }),
        fileChanges: [],
      })
    );
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.additions).toBe(35);
    expect(detail?.deletions).toBe(7);
    expect(detail?.filesChanged).toBe(4);
  });

  it("leaves openedAt null when the PR row has no persisted createdAt", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          githubCreatedAt: null,
          mergedAt: new Date("2026-07-03T09:13:00.000Z"),
        }),
      })
    );
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.openedAt).toBeNull();
    expect(detail?.mergedAt).toBe("2026-07-03T09:13:00.000Z");
  });

  it("even-splits the detail cost by the session's global branch count", async () => {
    const otherBranchId = "22222222-2222-4222-8222-222222222222";
    mockDetailCandidateSnapshots(mockDb, [branchId, otherBranchId]);
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([makeSessionLink(branchId, "s1", "1.00")])
      .mockResolvedValueOnce([
        { sourceId: "s1", targetId: branchId },
        { sourceId: "s1", targetId: otherBranchId },
      ]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.estimatedCostUsd).toBeCloseTo(1, 10);
    expect(detail?.attributedCostUsd).toBeCloseTo(0.5, 10);

    const countWhere = mockDb.artifactLink.findMany.mock.calls[1]?.[0]?.where;
    expect(countWhere).toMatchObject({
      organizationId,
      AND: expect.arrayContaining([
        {
          OR: expect.arrayContaining([
            sessionPrLinkKindWhere(SessionPrLinkAudience.Metric),
            {
              metadata: {
                path: ["linkKind"],
                equals: SessionArtifactLinkKind.SessionBranch,
              },
            },
          ]),
        },
        {
          OR: expect.arrayContaining([
            { branchParticipation: BranchParticipationKind.Wrote },
            { branchParticipation: null },
          ]),
        },
      ]),
    });
    expect(countWhere).not.toHaveProperty("targetId");
  });

  it("does not count metadata-reviewed legacy links in the even-split divisor", async () => {
    const reviewedBranchId = "22222222-2222-4222-8222-222222222222";
    mockDetailCandidateSnapshots(mockDb, [branchId, reviewedBranchId]);
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([makeSessionLink(branchId, "s1", "1.00")])
      .mockResolvedValueOnce([
        {
          sourceId: "s1",
          targetId: branchId,
          branchParticipation: BranchParticipationKind.Wrote,
          metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
        },
        {
          sourceId: "s1",
          targetId: reviewedBranchId,
          branchParticipation: null,
          metadata: reviewedBranchMetadata(),
        },
      ]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.estimatedCostUsd).toBeCloseTo(1, 10);
    expect(detail?.attributedCostUsd).toBeCloseTo(1, 10);
  });

  it("even-splits cost across pure session_branch links when no PR link exists", async () => {
    const siblingBranchId = "22222222-2222-4222-8222-222222222222";
    mockDetailCandidateSnapshots(mockDb, [branchId, siblingBranchId]);
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([
        makeSessionLink(branchId, "s1", "1.00", null, {
          linkKind: SessionArtifactLinkKind.SessionBranch,
        }),
      ])
      .mockResolvedValueOnce([
        { sourceId: "s1", targetId: branchId },
        { sourceId: "s1", targetId: siblingBranchId },
      ]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.estimatedCostUsd).toBeCloseTo(1, 10);
    expect(detail?.attributedCostUsd).toBeCloseTo(0.5, 10);
    const divisorWhere = mockDb.artifactLink.findMany.mock.calls[1]?.[0]?.where;
    expect(divisorWhere).toMatchObject({ organizationId });
    expect(divisorWhere).not.toHaveProperty("source");
    expect(divisorWhere).not.toHaveProperty("target");
    expect(mockDb.sessionDetail.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { artifactId: { in: ["s1"] } } })
    );
  });

  it("keeps the full session cost when the session touched only this branch", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([makeSessionLink(branchId, "s1", "1.00")])
      .mockResolvedValueOnce([{ sourceId: "s1", targetId: branchId }]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.estimatedCostUsd).toBeCloseTo(1, 10);
    expect(detail?.attributedCostUsd).toBeCloseTo(1, 10);
  });

  it("counts every denominator-candidate sibling in the even-split divisor", async () => {
    const sessionOnlySiblingId = "22222222-2222-4222-8222-222222222222";
    mockDetailCandidateSnapshots(mockDb, [branchId, sessionOnlySiblingId]);
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([makeSessionLink(branchId, "s1", "1.00")])
      .mockResolvedValueOnce([
        { sourceId: "s1", targetId: branchId },
        { sourceId: "s1", targetId: sessionOnlySiblingId },
      ]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.estimatedCostUsd).toBeCloseTo(1, 10);
    expect(detail?.attributedCostUsd).toBeCloseTo(0.5, 10);

    expect(mockDb.branchDetail.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { artifactId: { in: [branchId, sessionOnlySiblingId] } },
      })
    );
  });

  it("projects phaseSegments from linked-session lifecycle metadata", async () => {
    const pullRequest = makeCurrentPullRequestDetail({
      githubCreatedAt: new Date("2026-07-03T05:01:00.000Z"),
    });
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({
        currentPullRequestDetail: pullRequest,
        pullRequestDetails: [pullRequest],
      })
    );
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([
        makeSessionLink(
          branchId,
          "s1",
          "1.00",
          null,
          {
            linkKind: SessionArtifactLinkKind.SessionPr,
            method: "git_push",
            branchLifecycleEvents: [
              {
                kind: BranchLifecycleBoundaryKind.PrRaised,
                observedAt: "2026-07-03T05:01:00.000Z",
                evidenceId: "desktop-artifact-link:pr",
              },
              {
                kind: BranchLifecycleBoundaryKind.ReviewFeedback,
                observedAt: "2026-07-03T05:02:00.000Z",
                evidenceId: "desktop-artifact-link:review",
              },
              {
                kind: BranchLifecycleBoundaryKind.BranchWrite,
                observedAt: "2026-07-03T05:03:00.000Z",
                evidenceId: "desktop-artifact-link:push",
              },
            ],
          },
          BranchParticipationKind.Wrote,
          { sessionEndedAt: new Date("2026-07-03T05:04:00.000Z") }
        ),
      ])
      .mockResolvedValueOnce([{ sourceId: "s1", targetId: branchId }]);
    mockDb.agentSessionActivitySegment.findMany.mockResolvedValue([
      activitySegmentRow("s1", "plan", "05:00:00", "05:01:30"),
      activitySegmentRow("s1", "other", "05:01:30", "05:02:30"),
      activitySegmentRow("s1", "idle", "05:02:30", "05:04:00"),
    ]);
    mockActivityAttributionEvents(mockDb, [
      phaseTokenEvent("s1", "05:01:00", 0.2),
      phaseTokenEvent("s1", "05:02:00", 0.3),
      phaseTokenEvent("s1", "05:03:00", 0.5),
    ]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(
      detail?.sessions[0]?.phaseSegments?.map((segment) => segment.phase)
    ).toEqual([
      BranchLifecyclePhase.Build,
      BranchLifecyclePhase.Review,
      BranchLifecyclePhase.Rework,
    ]);
    expect(detail?.lifecyclePhaseStacks).toEqual([
      expect.objectContaining({
        phase: BranchLifecyclePhase.Build,
        sessionCount: 1,
      }),
      expect.objectContaining({
        phase: BranchLifecyclePhase.Review,
        sessionCount: 1,
      }),
      expect.objectContaining({
        phase: BranchLifecyclePhase.Rework,
        sessionCount: 1,
      }),
    ]);
    expect(
      detail?.phaseAttribution?.segments.map((segment) => segment.phase)
    ).toEqual([
      BranchVisibleLifecyclePhase.Build,
      BranchVisibleLifecyclePhase.Review,
      BranchVisibleLifecyclePhase.Rework,
    ]);
    expect(detail?.phaseAttribution?.coverage).toEqual({
      completeness: BranchPhaseAttributionCompleteness.Complete,
      subtotalUsd: 1,
    });
  });

  it("projects phaseSegments from pure session_branch lifecycle metadata", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([
        makeSessionLink(branchId, "s1", "1.00", null, {
          linkKind: SessionArtifactLinkKind.SessionBranch,
          branchLifecycleEvents: [
            {
              kind: BranchLifecycleBoundaryKind.BranchWrite,
              observedAt: "2026-07-03T05:01:00.000Z",
              evidenceId: "desktop-artifact-link:branch",
            },
          ],
        }),
      ])
      .mockResolvedValueOnce([{ sourceId: "s1", targetId: branchId }]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(
      detail?.sessions[0]?.phaseSegments?.map((segment) => segment.phase)
    ).toEqual([BranchLifecyclePhase.Build]);
  });

  it("keeps successful reviewed participation out of Branch spend", async () => {
    mockDetailCandidateSnapshots(mockDb, [branchId]);
    const reviewedLink = makeSuccessfulReviewSessionLink(branchId);
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          githubCreatedAt: new Date(0),
        }),
      })
    );
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([reviewedLink])
      .mockResolvedValueOnce([reviewedLink]);
    mockDb.agentSessionActivitySegment.findMany.mockResolvedValue([
      {
        agentSessionId: "review-session",
        phase: "other",
        startMs: 0,
        endMs: 100,
        confidence: 0.9,
      },
    ]);
    mockActivityAttributionEvents(mockDb, [
      {
        agentSessionId: "review-session",
        externalEventId: "review-spend",
        eventCreatedAt: new Date(50),
        estimatedCost: { toString: () => "1.00" },
        inputTokens: 100n,
        outputTokens: 50n,
        cacheReadTokens: 0n,
        cacheWriteTokens: 0n,
      },
    ]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.sessions).toEqual([]);
    expect(detail?.estimatedCostUsd).toBeNull();
    expect(detail?.attributedCostUsd).toBeNull();
    expect(detail?.owner).toBeNull();
    expect(detail?.associatedPullRequests).toMatchObject({
      selectedId: "closedloop-ai/closedloop-ai#7",
      completeness: {
        state: BranchAssociatedPullRequestCompletenessState.Complete,
      },
    });
    expect(detail?.lifecyclePhaseStacks ?? []).toEqual([]);
    expect(detail?.phaseAttribution).toBeUndefined();
    expect(tokenEventStatements(mockDb, renderSql)).toHaveLength(0);
  });

  it("projects current PR review authors as reviewed-only participants", async () => {
    const pullRequestDetail = makeCurrentPullRequestDetail({
      number: 42,
      reviews: [
        makeReview({
          githubReviewId: "review-1",
          authorLogin: "reviewer-one",
          authorAvatarUrl: "https://avatars.example/reviewer-one.png",
          htmlUrl:
            "https://github.com/closedloop-ai/closedloop-ai/pull/42#pullrequestreview-1",
          submittedAt: new Date("2026-07-03T06:00:00.000Z"),
        }),
        makeReview({
          githubReviewId: "review-dismissed",
          authorLogin: "dismissed-reviewer",
          state: ReviewDecision.Dismissed,
          submittedAt: new Date("2026-07-03T06:05:00.000Z"),
        }),
      ],
    });
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({
        currentPullRequestDetail: pullRequestDetail,
      })
    );
    mockDb.pullRequestDetail.findUnique.mockResolvedValue(pullRequestDetail);
    mockDb.artifactLink.findMany.mockResolvedValueOnce([]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.reviewedParticipants).toEqual([
      {
        login: "reviewer-one",
        avatarUrl: "https://avatars.example/reviewer-one.png",
        participation: BranchParticipationKind.Reviewed,
        state: ReviewDecision.Approved,
        submittedAt: "2026-07-03T06:00:00.000Z",
        providerReviewId: "review-1",
        providerUrl:
          "https://github.com/closedloop-ai/closedloop-ai/pull/42#pullrequestreview-1",
        prNumber: 42,
      },
    ]);
    expect(detail?.sessions).toEqual([]);
    expect(detail?.estimatedCostUsd).toBeNull();
    expect(detail?.attributedCostUsd).toBeNull();
    expect(detail?.owner).toBeNull();
    expect(detail?.lifecyclePhaseStacks).toBeUndefined();
  });

  it("projects backfilled PR review rows through the owned PR fallback", async () => {
    const pullRequestDetail = makeCurrentPullRequestDetail({
      reviews: [
        makeReview({
          githubReviewId: "backfilled-review",
          authorLogin: "historical-reviewer",
          state: ReviewDecision.Commented,
          htmlUrl:
            "https://github.com/closedloop-ai/closedloop-ai/pull/7#pullrequestreview-2",
          submittedAt: new Date("2026-07-03T07:00:00.000Z"),
        }),
      ],
    });
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({
        currentPullRequestDetail: null,
        pullRequestDetails: [pullRequestDetail],
      })
    );
    mockDb.pullRequestDetail.findUnique.mockResolvedValue(pullRequestDetail);
    mockDb.artifactLink.findMany.mockResolvedValueOnce([]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.reviewedParticipants).toEqual([
      expect.objectContaining({
        login: "historical-reviewer",
        participation: BranchParticipationKind.Reviewed,
        state: ReviewDecision.Commented,
        providerReviewId: "backfilled-review",
        prNumber: 7,
      }),
    ]);
    expect(detail?.sessions).toEqual([]);
    expect(detail?.estimatedCostUsd).toBeNull();
    expect(detail?.attributedCostUsd).toBeNull();
    expect(detail?.owner).toBeNull();
  });

  it("preserves canonical attributed zero with raw priced-zero parity", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([
        makeSessionLink(branchId, "s1", "0", null, null, null, {}, "max_20x"),
      ])
      .mockResolvedValueOnce([{ sourceId: "s1", targetId: branchId }]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.estimatedCostUsd).toBe(0);
    expect(detail?.attributedCostUsd).toBe(0);
    expect(detail?.lifecyclePhaseStacks).toBeUndefined();
    expect(detail?.phaseAttribution?.coverage).toMatchObject({
      completeness: BranchPhaseAttributionCompleteness.Unavailable,
    });
  });

  it("stamps each session's branch count so the activity rollup even-splits attributed cost", async () => {
    const otherBranchId = "22222222-2222-4222-8222-222222222222";
    mockDetailCandidateSnapshots(mockDb, [branchId, otherBranchId]);
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([makeSessionLink(branchId, "s1", "1.00")])
      .mockResolvedValueOnce([
        { sourceId: "s1", targetId: branchId },
        { sourceId: "s1", targetId: otherBranchId },
      ]);
    mockDb.agentSessionActivitySegment.findMany.mockResolvedValue([
      {
        agentSessionId: "s1",
        phase: "implement",
        startMs: 0,
        endMs: 100,
        confidence: 0.9,
      },
    ]);
    mockActivityAttributionEvents(mockDb, [
      {
        agentSessionId: "s1",
        eventCreatedAt: new Date(50),
        estimatedCost: { toString: () => "1.00" },
        inputTokens: 100,
        outputTokens: 50,
      },
    ]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.sessions[0]?.branchCount).toBe(2);
    expect(detail?.estimatedCostUsd).toBeCloseTo(1, 10);
    expect(detail?.attributedCostUsd).toBeCloseTo(0.5, 10);
    const rollup = rollupBranchActivity(detail!);
    expect(
      rollup.activities.find((a) => a.phase === "implement")?.costUsd
    ).toBeCloseTo(0.5, 10);
    expect(rollup.unattributed.costUsd).toBe(0);
  });

  it("org-scopes the activity session cohort on getBranchDetail", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([makeSessionLink(branchId, "s1", "1.00")])
      .mockResolvedValueOnce([{ sourceId: "s1", targetId: branchId }]);

    await branchReadService.getBranchDetail(organizationId, branchId);

    const events = tokenEventStatements(mockDb, renderSql)[0];
    expect(renderSql(events)).toMatch(ORG_SCOPED_SESSIONS_PATTERN);
    expect(collectSqlValues(events)).toEqual(
      expect.arrayContaining([organizationId, ["s1"]])
    );
  });

  it("reports complete coverage past the retired token-event ceiling (ISS-14592)", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({ currentPullRequestDetail: null, pullRequestDetails: [] })
    );
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([
        makeSessionLink(branchId, "s1", "1.00", null, {
          linkKind: SessionArtifactLinkKind.SessionBranch,
          branchLifecycleEvents: [
            {
              kind: BranchLifecycleBoundaryKind.BranchWrite,
              observedAt: new Date(50).toISOString(),
            },
          ],
        }),
      ])
      .mockResolvedValueOnce([{ sourceId: "s1", targetId: branchId }]);
    mockDb.agentSessionActivitySegment.findMany.mockResolvedValue([
      {
        agentSessionId: "s1",
        phase: "other",
        startMs: 0,
        endMs: 100,
        confidence: 0.9,
      },
    ]);
    mockActivityAttributionEvents(
      mockDb,
      Array.from({ length: 10_001 }, (_, index) => ({
        agentSessionId: "s1",
        eventCreatedAt: new Date(50),
        estimatedCost: { toString: () => "0.0001" },
        inputTokens: index === 0 ? 1n : 0n,
        outputTokens: 0n,
        cacheReadTokens: 0n,
        cacheWriteTokens: 0n,
      }))
    );

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.phaseAttribution?.segments[0]?.phase).toBe(
      BranchVisibleLifecyclePhase.Build
    );
    expect(detail?.phaseAttribution?.coverage).toEqual({
      completeness: BranchPhaseAttributionCompleteness.Complete,
      subtotalUsd: 1.0001,
    });
  });

  it("excludes malformed spend rows instead of netting them into a plausible subtotal", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({ currentPullRequestDetail: null, pullRequestDetails: [] })
    );
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([
        makeSessionLink(branchId, "s1", "2.00", null, {
          linkKind: SessionArtifactLinkKind.SessionBranch,
          branchLifecycleEvents: [
            {
              kind: BranchLifecycleBoundaryKind.BranchWrite,
              observedAt: new Date(50).toISOString(),
            },
          ],
        }),
      ])
      .mockResolvedValueOnce([{ sourceId: "s1", targetId: branchId }]);
    mockDb.agentSessionActivitySegment.findMany.mockResolvedValue([
      {
        agentSessionId: "s1",
        phase: "implement",
        startMs: 0,
        endMs: 100,
        confidence: 0.9,
      },
    ]);
    mockActivityAttributionEvents(mockDb, [
      {
        agentSessionId: "s1",
        externalEventId: "valid-spend",
        eventCreatedAt: new Date(50),
        estimatedCost: { toString: () => "2.00" },
        inputTokens: 100n,
        outputTokens: 50n,
        cacheReadTokens: 0n,
        cacheWriteTokens: 0n,
      },
      {
        agentSessionId: "s1",
        externalEventId: "invalid-spend",
        eventCreatedAt: new Date(50),
        estimatedCost: { toString: () => "-1.00" },
        inputTokens: -10n,
        outputTokens: 0n,
        cacheReadTokens: 0n,
        cacheWriteTokens: 0n,
      },
    ]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.phaseAttribution?.segments[0]).toMatchObject({
      estimatedCostUsd: 2,
      inputTokens: 100,
      outputTokens: 50,
    });
    expect(detail?.phaseAttribution?.coverage).toEqual({
      completeness: BranchPhaseAttributionCompleteness.Partial,
      reason: BranchPhaseAttributionCompletenessReason.PricingIncomplete,
      subtotalUsd: 2,
    });
  });

  it("populates the detail commit rail from the CommitDetail SSOT (oldest-first)", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    mockDb.commitDetail.findMany.mockResolvedValue([
      {
        sha: "sha-late",
        committedAt: new Date("2026-07-02T00:00:00Z"),
        message: "later",
      },
      {
        sha: "sha-early",
        committedAt: new Date("2026-07-01T00:00:00Z"),
        message: null,
      },
      { sha: "sha-unpositioned", committedAt: null, message: "no time" },
    ]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.commits).toEqual([
      {
        sha: "sha-early",
        committedAt: "2026-07-01T00:00:00.000Z",
        message: "",
      },
      {
        sha: "sha-late",
        committedAt: "2026-07-02T00:00:00.000Z",
        message: "later",
      },
    ]);
    expect(mockDb.commitDetail.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { branchArtifactId: branchId },
      })
    );
  });

  it("derives linkedArtifacts from the branch name (deduped, canonical slugs)", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({ branchName: "fea-3457-fix/pln-988-and-fea-3457-again" })
    );
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.linkedArtifacts).toEqual([
      {
        slug: "FEA-3457",
        evidence: { kind: BranchLinkedArtifactEvidenceKind.BranchNameSlug },
      },
      {
        slug: "PLN-988",
        evidence: { kind: BranchLinkedArtifactEvidenceKind.BranchNameSlug },
      },
    ]);
  });

  it("returns no linkedArtifacts for a slug-less branch name", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({ branchName: "just-a-feature" })
    );
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.linkedArtifacts).toEqual([]);
  });

  it("ignores stale current PR pointers when push state makes a branch visible", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          branchArtifactId: branchId,
          repositoryId: "repo-2",
          number: 42,
          title: "Foreign PR",
        }),
        firstPushedAt: now,
        headSha: "pushed-head",
        headShaSource: BranchHeadShaSource.PushWebhook,
        pullRequestDetails: [],
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
    });

    expect(response.items[0]).toMatchObject({
      dataState: BranchDataState.NoSessions,
      prNumber: null,
      prTitle: null,
      prUrl: null,
      sessionIds: [],
    });
  });

  it("composes dual-evidence Product membership with status and search filters", async () => {
    mockDb.artifact.findMany.mockResolvedValue([]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
      search: "feature",
      status: [BranchStatus.Open],
    });

    const sql = branchCandidateSql(mockDb);
    expect(sql).toContain(
      "(b.has_wrote_session AND b.verified_publication AND b.repository_authority_eligible)"
    );
    expect(sql).not.toContain("FROM pull_request_detail published_pr");
    expect(sql).toContain("pr.pr_state NOT IN");
    expect(sql).toContain("a.name ILIKE");
    expect(sql).toContain("pr.id =");
    expect(sql).not.toContain("is_current");
  });

  it("uses the same dual-evidence candidate gate for usage and analytics reads", async () => {
    mockBranchCandidateIds(mockDb, []);
    mockBranchCandidateIds(mockDb, []);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    await branchReadService.getBranchUsage(organizationId, {
      limit: 10,
      offset: 0,
    });
    await branchReadService.getBranchAnalytics(organizationId, {
      limit: 10,
      offset: 0,
    });

    const sql = branchCandidateSql(mockDb);
    expect(sql).toContain(
      "(b.has_wrote_session AND b.verified_publication AND b.repository_authority_eligible)"
    );
    expect(sql).not.toContain("FROM pull_request_detail published_pr");
  });

  it("applies the contributor predicate to usage and analytics candidate reads", async () => {
    mockBranchCandidateIds(mockDb, []);
    mockBranchCandidateIds(mockDb, []);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    await branchReadService.getBranchUsage(organizationId, {
      limit: 10,
      offset: 0,
      contributorUserId,
    });
    await branchReadService.getBranchAnalytics(organizationId, {
      limit: 10,
      offset: 0,
      contributorUserId,
    });

    const sql = branchCandidateSql(mockDb);
    expect(sql).toContain("FROM artifact_links al");
    expect(sql).toContain("session_detail sd");
    expect(branchCandidateValues(mockDb)).toEqual(
      expect.arrayContaining([contributorUserId])
    );
  });

  it("aggregates usage over the full filtered set without paginating", async () => {
    const secondBranchId = "22222222-2222-4222-8222-222222222222";
    mockBranchCandidateIds(mockDb, [branchId, secondBranchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({ id: branchId }),
      makeBranchRow({ id: secondBranchId }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.getBranchUsage(organizationId, {
      limit: 7,
      offset: 14,
    });

    const sql = branchCandidateSql(mockDb);
    expect(sql).not.toMatch(OLD_BRANCH_CANDIDATE_PAGE_LIMIT_PATTERN);
    expect(sql).not.toContain("OFFSET 0");
    expect(branchCandidateValues(mockDb)).not.toEqual(
      expect.arrayContaining([7, 14])
    );
    expect(mockDb.artifact.findMany).not.toHaveBeenCalled();
    expect(mockDb.artifactLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          targetId: { in: [branchId, secondBranchId] },
        }),
      })
    );
    expect(response.totalBranches).toBe(2);
  });

  it("returns zero usage totals for an empty corpus", async () => {
    mockBranchCandidateIds(mockDb, []);
    mockDb.artifact.findMany.mockResolvedValue([]);

    const response = await branchReadService.getBranchUsage(organizationId, {
      limit: 10,
      offset: 0,
    });

    expect(response).toMatchObject({
      viewerScope: BranchViewerScope.Organization,
      totalBranches: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCacheWriteTokens: 0,
      totalEstimatedCost: 0,
      apiEstimatedCost: 0,
      subscriptionEstimatedCost: 0,
      byActor: [],
    });
    expect(mockDb.artifactLink.findMany).not.toHaveBeenCalled();
  });

  it("medians the branch file-cache LOC, not the PR's reported line counts", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        status: GitHubPRState.Merged,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          prState: GitHubPRState.Merged,
          closedAt: now,
          mergedAt: now,
          additions: 35,
          deletions: 7,
        }),
        fileChanges: [
          { additions: 10, deletions: 5, path: "a.ts" },
          { additions: 2, deletions: 3, path: "b.ts" },
        ],
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.getBranchAnalytics(
      organizationId,
      { limit: 10, offset: 0 }
    );

    expect(response.medianPrSize.value).toBe(20);
    expect(response.canonicalMetrics).toMatchObject({ cohortSize: 1 });
    expect(mockDb.artifact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          branch: { isNot: null },
          id: { in: [branchId] },
          organizationId,
          type: ArtifactType.BRANCH,
        },
      })
    );
  });

  it("sizes from branch LOC when the PR LOC fields are still null", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        status: GitHubPRState.Merged,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          prState: GitHubPRState.Merged,
          closedAt: now,
          mergedAt: now,
          additions: null,
          deletions: null,
        }),
        fileChanges: [
          { additions: 10, deletions: 5, path: "a.ts" },
          { additions: 2, deletions: 3, path: "b.ts" },
        ],
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.getBranchAnalytics(
      organizationId,
      { limit: 10, offset: 0 }
    );

    expect(response.medianPrSize.value).toBe(20);
  });

  it("sizes from branch LOC when the PR LOC fields are partial", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        status: GitHubPRState.Merged,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          prState: GitHubPRState.Merged,
          closedAt: now,
          mergedAt: now,
          additions: 35,
          deletions: null,
        }),
        fileChanges: [
          { additions: 10, deletions: 5, path: "a.ts" },
          { additions: 2, deletions: 3, path: "b.ts" },
        ],
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.getBranchAnalytics(
      organizationId,
      { limit: 10, offset: 0 }
    );

    expect(response.medianPrSize.value).toBe(20);
  });

  it("excludes un-enriched merged branches from the median instead of counting them as 0", async () => {
    const enrichedId = branchId;
    const unenrichedId = "44444444-4444-4444-8444-444444444444";
    mockBranchCandidateIds(mockDb, [enrichedId, unenrichedId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        id: enrichedId,
        status: GitHubPRState.Merged,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          branchArtifactId: enrichedId,
          prState: GitHubPRState.Merged,
          closedAt: now,
          mergedAt: now,
        }),
        fileChanges: [{ additions: 25, deletions: 15, path: "a.ts" }],
      }),
      makeBranchRow({
        id: unenrichedId,
        status: GitHubPRState.Merged,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          branchArtifactId: unenrichedId,
          prState: GitHubPRState.Merged,
          closedAt: now,
          mergedAt: now,
          additions: 200,
          deletions: 50,
        }),
        fileChanges: [],
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.getBranchAnalytics(
      organizationId,
      { limit: 10, offset: 0 }
    );

    expect(response.medianPrSize.value).toBe(40);
  });

  it("calculates median PR size from the full filtered corpus, not the requested page", async () => {
    const pagedOpenBranchId = "22222222-2222-4222-8222-222222222222";
    const hiddenMergedBranchId = "33333333-3333-4333-8333-333333333333";
    mockBranchCandidateIds(mockDb, [pagedOpenBranchId, hiddenMergedBranchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        id: pagedOpenBranchId,
        status: GitHubPRState.Open,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          branchArtifactId: pagedOpenBranchId,
          prState: GitHubPRState.Open,
          additions: 5,
          deletions: 5,
        }),
      }),
      makeBranchRow({
        id: hiddenMergedBranchId,
        status: GitHubPRState.Merged,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          branchArtifactId: hiddenMergedBranchId,
          prState: GitHubPRState.Merged,
          mergedAt: now,
          additions: 80,
          deletions: 20,
        }),
        fileChanges: [{ additions: 80, deletions: 20, path: "a.ts" }],
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.getBranchAnalytics(
      organizationId,
      { limit: 1, offset: 0 }
    );

    expect(response.medianPrSize.value).toBe(100);
    const initialCandidateSql = renderSql(mockDb.$queryRaw.mock.calls[0]?.[0]);
    expect(initialCandidateSql).not.toMatch(
      OLD_BRANCH_CANDIDATE_PAGE_LIMIT_PATTERN
    );
    expect(initialCandidateSql).not.toContain("OFFSET 0");
  });

  it("reports merge rate as merged over DECIDED PRs, excluding still-open PRs (FEA-2943)", async () => {
    const closedBranchId = "22222222-2222-4222-8222-222222222222";
    const openBranchId = "44444444-4444-4444-8444-444444444444";
    mockBranchCandidateIds(mockDb, [branchId, closedBranchId, openBranchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        id: branchId,
        status: GitHubPRState.Merged,
        firstPushedAt: now,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          prState: GitHubPRState.Merged,
          mergedAt: now,
        }),
      }),
      makeBranchRow({
        id: closedBranchId,
        status: GitHubPRState.Closed,
        firstPushedAt: now,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          branchArtifactId: closedBranchId,
          prState: GitHubPRState.Closed,
          closedAt: now,
          mergedAt: null,
        }),
      }),
      makeBranchRow({
        id: openBranchId,
        status: GitHubPRState.Open,
        firstPushedAt: now,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          branchArtifactId: openBranchId,
          prState: GitHubPRState.Open,
          mergedAt: null,
        }),
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.getBranchAnalytics(
      organizationId,
      { limit: 10, offset: 0 }
    );

    expect(response.mergeRate).toMatchObject({
      value: 50,
      state: BranchKpiState.Available,
    });
  });

  it('counts "Merged PRs" by latest MERGED PR state for cross-surface parity (FEA-3089)', async () => {
    const mergedPrBranchId = "22222222-2222-4222-8222-222222222222";
    const statusMergedNoPrBranchId = "33333333-3333-4333-8333-333333333333";
    mockBranchCandidateIds(mockDb, [
      mergedPrBranchId,
      statusMergedNoPrBranchId,
    ]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        id: mergedPrBranchId,
        status: GitHubPRState.Merged,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          branchArtifactId: mergedPrBranchId,
          prState: GitHubPRState.Merged,
          mergedAt: now,
        }),
      }),
      makeBranchRow({
        id: statusMergedNoPrBranchId,
        status: GitHubPRState.Merged,
        currentPullRequestDetail: null,
        firstPushedAt: now,
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.getBranchAnalytics(
      organizationId,
      { limit: 10, offset: 0 }
    );

    expect(response.mergedCount).toMatchObject({
      value: 1,
      state: BranchKpiState.Available,
    });
    expect(response.mergeRate).toMatchObject({
      value: 100,
      state: BranchKpiState.Available,
    });
  });

  it("counts a stale-open-but-merged PR ONLY as merged, never active (FEA-4333)", async () => {
    const staleOpenMergedId = "22222222-2222-4222-8222-222222222222";
    const genuinelyOpenId = "33333333-3333-4333-8333-333333333333";
    mockBranchCandidateIds(mockDb, [staleOpenMergedId, genuinelyOpenId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        id: staleOpenMergedId,
        status: GitHubPRState.Open,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          branchArtifactId: staleOpenMergedId,
          prState: GitHubPRState.Open,
          mergedAt: now,
        }),
      }),
      makeBranchRow({
        id: genuinelyOpenId,
        status: GitHubPRState.Open,
        currentPullRequestDetail: makeCurrentPullRequestDetail({
          branchArtifactId: genuinelyOpenId,
          prState: GitHubPRState.Open,
          mergedAt: null,
        }),
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.getBranchAnalytics(
      organizationId,
      { limit: 10, offset: 0 }
    );

    expect(response.mergedCount).toMatchObject({
      value: 1,
      state: BranchKpiState.Available,
    });
    expect(response.activePrCount).toMatchObject({
      value: 1,
      state: BranchKpiState.Available,
    });
    expect(response.activeBranchCount).toMatchObject({
      value: 1,
      state: BranchKpiState.Available,
    });
    expect(response.mergeRate).toMatchObject({
      value: 100,
      state: BranchKpiState.Available,
    });
  });

  it("reads the branch corpus with the narrowed analytics select", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({ status: GitHubPRState.Merged }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);
    await branchReadService.getBranchAnalytics(organizationId, {
      limit: 10,
      offset: 0,
    });
    const select = mockDb.artifact.findMany.mock.calls.at(-1)?.[0]?.select;
    expect(select?.branch?.select?.repository?.select).toEqual({
      fullName: true,
      githubRepoId: true,
    });
    expect(select?.branch?.select?.checksStatus).toBeUndefined();
    expect(select?.pullRequestDetails?.select?.body).toBeUndefined();
    expect(select?.pullRequestDetails?.select?.repository?.select).toEqual({
      fullName: true,
      githubRepoId: true,
    });
    expect(select?.status).toBe(true);
    expect(select?.pullRequestDetails?.select?.prState).toBe(true);
    expect(select?.branch?.select?.fileCacheHeadSha).toBe(true);
    expect(select?.branch?.select?.firstPushedAt).toBe(true);
  });

  it("routes full session-link chunks through raw SQL instead of one unbounded IN", async () => {
    const chunkSize = 1000;
    const ids = Array.from({ length: 1001 }, (_, index) => `branch-${index}`);
    mockDb.$queryRaw.mockImplementation((query) => {
      const rows = renderSql(query).includes(
        "INNER JOIN session_detail session"
      )
        ? []
        : ids.map((id) => mockCandidateSnapshotRow(id, 0));
      return Promise.resolve(rows);
    });
    mockDb.artifact.findMany.mockResolvedValue(
      ids.map((id) => makeBranchRow({ id }))
    );
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    await branchReadService.getBranchUsage(organizationId, {
      limit: 10,
      offset: 0,
    });

    const rawSessionUsageQuery = mockDb.$queryRaw.mock.calls
      .map((call) => call[0])
      .find((query) =>
        renderSql(query).includes("INNER JOIN session_detail session")
      );
    expect(rawSessionUsageQuery).toBeDefined();
    const rawValues = collectSqlValues(rawSessionUsageQuery);
    expect(rawValues).toContain(ids[0]);
    expect(rawValues).toContain(ids[chunkSize - 1]);
    expect(rawValues).not.toContain(ids[chunkSize]);
    expect(mockDb.artifactLink.findMany).toHaveBeenCalledTimes(1);
    expect(mockDb.artifactLink.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          targetId: { in: ids.slice(chunkSize) },
        }),
      })
    );
  });

  it("returns unavailable analytics KPIs for an empty corpus", async () => {
    mockBranchCandidateIds(mockDb, []);
    mockDb.artifact.findMany.mockResolvedValue([]);

    const response = await branchReadService.getBranchAnalytics(
      organizationId,
      { limit: 10, offset: 0 }
    );

    expect(response).toMatchObject({
      viewerScope: BranchViewerScope.Organization,
      medianPrSize: { value: null, state: BranchKpiState.Unavailable },
      mergeRate: { value: null, state: BranchKpiState.Unavailable },
      locPerDollar: { value: null, state: BranchKpiState.Unavailable },
      totalSpendUsd: { value: null, state: BranchKpiState.Unavailable },
      activePrCount: { value: null, state: BranchKpiState.Unavailable },
      mergedCount: { value: null, state: BranchKpiState.Unavailable },
      activeBranchCount: { value: null, state: BranchKpiState.Unavailable },
    });
    expect(mockDb.artifactLink.findMany).not.toHaveBeenCalled();
  });

  it("keeps zero-denominator analytics KPIs unavailable", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        fileChanges: [{ additions: 10, deletions: 5, path: "a.ts" }],
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.getBranchAnalytics(
      organizationId,
      { limit: 10, offset: 0 }
    );

    expect(response.locPerDollar).toMatchObject({
      value: null,
      state: BranchKpiState.Unavailable,
    });
    expect(response.totalSpendUsd).toMatchObject({
      value: null,
      state: BranchKpiState.Unavailable,
    });
  });

  it("counts a session spanning multiple branches once in usage totals", async () => {
    const secondBranchId = "22222222-2222-4222-8222-222222222222";
    const branchIds = [branchId, secondBranchId];
    const rows = [
      makeBranchRow(),
      makeBranchRow({ id: secondBranchId, repositoryFullName: "acme/web" }),
    ];
    const links = branchIds.map((id) =>
      makeSessionLink(id, "session-1", "1.25")
    );

    mockBranchCandidateIds(mockDb, branchIds);
    mockDb.artifact.findMany.mockResolvedValue(rows);
    mockDb.artifactLink.findMany.mockResolvedValue(links);

    mockBranchCandidateIds(mockDb, branchIds);
    mockDb.artifact.findMany.mockResolvedValue(rows);
    mockDb.artifactLink.findMany.mockResolvedValue(links);

    const usage = await branchReadService.getBranchUsage(organizationId, {
      limit: 50,
      offset: 0,
    });

    expect(usage.totalEstimatedCost).toBeCloseTo(1.25, 10);
    expect(usage.totalInputTokens).toBe(10);
    expect(usage.totalOutputTokens).toBe(20);
    expect(usage.totalCacheReadTokens).toBe(30);
    expect(usage.totalCacheWriteTokens).toBe(40);
  });

  it("renders Value per $ as Unavailable (not Infinity) when the enriched spend is zero", async () => {
    mockBranchCandidateIds(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        fileChanges: [{ additions: 200, deletions: 50, path: "a.ts" }],
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(branchId, "session-1", "0"),
    ]);

    const response = await branchReadService.getBranchAnalytics(
      organizationId,
      { limit: 10, offset: 0 }
    );

    expect(response.locPerDollar).toMatchObject({
      value: null,
      state: BranchKpiState.Unavailable,
    });
    expect(Number.isFinite(response.locPerDollar.value ?? 0)).toBe(true);
  });
});

function branchCandidateValues(
  mockDb: ReturnType<typeof createMockDb>
): unknown[] {
  return mockDb.$queryRaw.mock.calls.flatMap((call) =>
    collectSqlValues(call[0])
  );
}

function activitySegmentRow(
  agentSessionId: string,
  phase: string,
  startTime: string,
  endTime: string
) {
  return {
    agentSessionId,
    phase,
    startMs: Date.parse(`2026-07-03T${startTime}.000Z`),
    endMs: Date.parse(`2026-07-03T${endTime}.000Z`),
    confidence: 0.9,
  };
}

function phaseTokenEvent(
  agentSessionId: string,
  time: string,
  estimatedCost: number
) {
  return {
    agentSessionId,
    eventCreatedAt: new Date(`2026-07-03T${time}.000Z`),
    estimatedCost: { toString: () => String(estimatedCost) },
    inputTokens: 10n,
    outputTokens: 5n,
    cacheReadTokens: 3n,
    cacheWriteTokens: 1n,
  };
}

function reviewedBranchMetadata() {
  return {
    linkKind: SessionArtifactLinkKind.SessionBranch,
    relationTypes: [SessionPrRelationType.Reviewed],
    branchLifecycleEvents: [
      {
        kind: BranchLifecycleBoundaryKind.ReviewFeedback,
        observedAt: "2026-07-03T09:13:00.000Z",
      },
    ],
  };
}

const ORG_SCOPED_SESSIONS_PATTERN =
  /WITH authorized_sessions AS MATERIALIZED \([\s\S]*?AND artifact\.organization_id = /;
