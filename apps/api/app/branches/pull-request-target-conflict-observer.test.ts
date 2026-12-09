import { GitHubPRState } from "@repo/api/src/types/github-status";
import { withDb } from "@repo/database";
import { GitHubTargetMergeability } from "@repo/github/pull-request-target-mergeability";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reportSessionMeshImpactEvidenceInvalid } from "@/lib/observability/session-mesh-impact-evidence";
import {
  observePullRequestTargetConflict,
  recordPullRequestTargetConflictObservation,
} from "./pull-request-target-conflict-observer";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule();
});
vi.mock("@/lib/observability/session-mesh-impact-evidence", () => ({
  reportSessionMeshImpactEvidenceInvalid: vi.fn(),
}));

const db = {
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
  sessionMeshTargetConflictState: { findUnique: vi.fn(), upsert: vi.fn() },
  sessionMeshTargetConflictObservation: { create: vi.fn() },
};

describe("target conflict observation trust boundary", () => {
  beforeEach(() => {
    vi.mocked(withDb.tx).mockImplementation((run) => run(db as never));
  });

  it("does not fabricate an unknown observation from an old omitted provider field", async () => {
    expect(
      await recordPullRequestTargetConflictObservation({
        ...input(),
        targetMergeability: undefined,
      })
    ).toBe(false);
    expect(withDb.tx).not.toHaveBeenCalled();
  });

  it("does not persist when the locked org/provider identity query matched nothing", async () => {
    db.$queryRaw.mockResolvedValue([]);
    expect(await recordPullRequestTargetConflictObservation(input())).toBe(
      false
    );
    expect(
      db.sessionMeshTargetConflictObservation.create
    ).not.toHaveBeenCalled();
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it("does not manufacture target-conflict history from a first terminal PR snapshot", async () => {
    db.$queryRaw.mockResolvedValue([{ id: "pr-id" }]);
    db.sessionMeshTargetConflictState.findUnique.mockResolvedValue(null);
    expect(
      await recordPullRequestTargetConflictObservation({
        ...input(),
        prState: GitHubPRState.Merged,
      })
    ).toBe(false);
    expect(
      db.sessionMeshTargetConflictObservation.create
    ).not.toHaveBeenCalled();
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it("routes corrupt persisted evidence to the existing monitored invariant path and writes no count", async () => {
    db.$queryRaw.mockResolvedValue([{ id: "pr-id" }]);
    db.sessionMeshTargetConflictState.findUnique.mockResolvedValue({
      lastState: "corrupt",
      lastPrState: GitHubPRState.Open,
      lastObservedAt: new Date("2026-12-04T11:59:59Z"),
      openEpisodeKey: null,
      openEpisodeStartedAt: null,
    });
    await expect(
      observePullRequestTargetConflict(input())
    ).resolves.toBeUndefined();
    expect(reportSessionMeshImpactEvidenceInvalid).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-id",
        pullRequestDetailId: "pr-id",
        providerPullRequestId: "123",
      })
    );
    expect(
      db.sessionMeshTargetConflictObservation.create
    ).not.toHaveBeenCalled();
    expect(db.$executeRaw).not.toHaveBeenCalled();
  });

  it("persists first-seen warning evidence as incomplete zero starts, not a rollout spike", async () => {
    db.$queryRaw.mockResolvedValue([{ id: "pr-id" }]);
    db.sessionMeshTargetConflictState.findUnique.mockResolvedValue(null);
    db.sessionMeshTargetConflictObservation.create.mockResolvedValue({
      id: "observation-id",
    });
    expect(await recordPullRequestTargetConflictObservation(input())).toBe(
      true
    );
    expect(db.sessionMeshTargetConflictObservation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          episodeStarted: false,
          coverageGap: true,
          episodeKey: expect.any(String),
        }),
      })
    );
    expect(db.sessionMeshTargetConflictState.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          openEpisodeKey: expect.any(String),
          openEpisodeStartedAt: input().observedAt,
        }),
      })
    );
    const projection = db.$executeRaw.mock.calls[0]?.[0];
    expect(projection.values.slice(-3)).toEqual([0, 1, 0]);
  });
});

function input() {
  return {
    organizationId: "org-id",
    pullRequestDetailId: "pr-id",
    providerPullRequestId: "123",
    observedAt: new Date("2026-12-04T12:00:00Z"),
    targetRef: "main",
    headSha: "head-sha",
    targetSha: "target-sha",
    targetMergeability: GitHubTargetMergeability.Conflicting,
    prState: GitHubPRState.Open,
  };
}
