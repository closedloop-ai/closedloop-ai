import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({
    ChecksStatus: { UNKNOWN: "UNKNOWN" },
  });
});

vi.mock("@repo/github", async () => {
  const actual =
    await vi.importActual<typeof import("@repo/github")>("@repo/github");
  return {
    ...actual,
    getSinglePullRequestWithProviderResult: vi.fn(),
  };
});

const syncServiceMocks = vi.hoisted(() => ({
  refreshTombstonedBranchPullRequest: vi.fn(),
}));

vi.mock("@/app/integrations/github/sync-service", () => ({
  GitHubServerSyncReason: {
    NoEligibleSessionReference: "no_eligible_session_reference",
  },
  GitHubServerSyncStatus: {
    Failed: "failed",
    NotApplicable: "not_applicable",
    Refreshed: "refreshed",
    Retryable: "retryable",
  },
  githubServerSyncService: {
    refreshTombstonedBranchPullRequest:
      syncServiceMocks.refreshTombstonedBranchPullRequest,
  },
}));

const agentSessionsServiceMocks = vi.hoisted(() => ({
  findSessionDetail: vi.fn(),
}));

vi.mock("@/app/agent-sessions/service", () => ({
  agentSessionsService: {
    findSessionDetail: agentSessionsServiceMocks.findSessionDetail,
  },
}));

import { ArtifactType } from "@repo/database";
import {
  branchCandidateSql,
  branchId,
  createMockDb,
  makeBranchRow,
  makeSessionLink,
  mockBranchCandidatePage,
  now,
  organizationId,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import { mockWithDbCall, mockWithDbTx } from "../../__tests__/utils/db-helpers";
import { branchReadService } from "./branch-read-service";

afterEach(() => {
  vi.useRealTimers();
});

describe("branchReadService Product corpus membership visibility (ISS-6541)", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
    syncServiceMocks.refreshTombstonedBranchPullRequest.mockResolvedValue({
      status: "failed",
      reason: "no_eligible_session_reference",
    });
  });

  it("composes explicit Wrote with verified publication and never infers either from head sha", async () => {
    mockBranchCandidatePage(mockDb, []);
    mockDb.artifact.findMany.mockResolvedValue([]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
    });

    const sql = branchCandidateSql(mockDb);
    expect(sql).toContain(
      "(b.has_wrote_session AND b.verified_publication AND b.repository_authority_eligible)"
    );
    expect(sql).not.toContain("head_sha");

    mockDb.artifact.findFirst.mockResolvedValue(null);

    await expect(
      branchReadService.getBranchDetail(organizationId, branchId)
    ).resolves.toBeNull();

    const detailWhere = mockDb.artifact.findFirst.mock.calls[0]?.[0]?.where as {
      AND?: unknown;
      type?: string;
      organizationId?: string;
    };
    expect(detailWhere.AND).toBeUndefined();
    expect(detailWhere.type).toBe(ArtifactType.BRANCH);
    expect(detailWhere.organizationId).toBe(organizationId);
  });

  it("keeps a repo-less non-App Branch the stored authority value admits", async () => {
    mockBranchCandidatePage(mockDb, [branchId]);
    mockDb.artifact.findMany.mockResolvedValue([
      makeBranchRow({
        currentPullRequestDetail: null,
        repositoryId: null,
        repositoryFullName: "octocat/private-fork",
        firstPushedAt: null,
      }),
    ]);
    mockDb.artifactLink.findMany.mockResolvedValue([
      makeSessionLink(branchId, "s-nonapp", "0.00"),
    ]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
    });

    expect(branchCandidateSql(mockDb)).toContain(
      "b.repository_authority_eligible"
    );
    expect(response.items).toHaveLength(1);
    expect(response.items[0]).toMatchObject({
      id: branchId,
      repoFullName: "octocat/private-fork",
      prNumber: null,
      sessionIds: ["s-nonapp"],
    });
  });

  it("excludes a synced Branch with neither Wrote nor publication evidence", async () => {
    mockBranchCandidatePage(mockDb, []);
    mockDb.artifact.findMany.mockResolvedValue([]);
    mockDb.artifactLink.findMany.mockResolvedValue([]);

    const response = await branchReadService.listBranches(organizationId, {
      limit: 10,
      offset: 0,
    });

    expect(response.items).toEqual([]);
    expect(mockDb.artifact.findMany).not.toHaveBeenCalled();
  });
});
