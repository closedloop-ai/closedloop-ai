import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { type GitHubSyncRequest, Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    $queryRaw: vi.fn(),
    gitHubSyncRequest: { findFirst: vi.fn() },
    gitHubIssueMirror: { updateMany: vi.fn() },
  },
}));
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  withDb: { tx: (fn: (db: typeof h.db) => unknown) => fn(h.db) },
}));

import { githubIssueStateProjectionService } from "./issue-state-projection-service";
import { GitHubSyncWorkKind } from "./work-kind";

const org = "01900000-0000-7000-8000-000000000001";
const artifactId = "01900000-0000-7000-8000-000000000002";
function claim(): GitHubSyncRequest {
  return {
    id: "request",
    organizationId: org,
    actorId: null,
    operationKey: "relations",
    subjectKey: "repo",
    kind: GitHubSyncWorkKind.IssueRelations,
    claimGeneration: 3,
    attempts: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    nextAttemptAt: new Date(),
    claimedAt: new Date(),
    lastError: null,
    payload: { artifactId },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  h.db.$queryRaw.mockResolvedValue([
    { id: "mirror", artifactId, repositoryId: "repository", number: 1 },
  ]);
  h.db.gitHubSyncRequest.findFirst.mockResolvedValue(null);
});
describe("committed issue sync state", () => {
  it("ends Pending only after the last targeted durable job settled", async () => {
    await githubIssueStateProjectionService.refresh(claim());
    expect(h.db.gitHubIssueMirror.updateMany).toHaveBeenCalledWith({
      where: {
        id: "mirror",
        organizationId: org,
        state: GitHubIssueSyncState.Pending,
        conflict: { equals: Prisma.DbNull },
      },
      data: { state: GitHubIssueSyncState.Current },
    });
  });
  it("keeps Pending while a newer native edit or source relation page is queued", async () => {
    h.db.gitHubSyncRequest.findFirst.mockResolvedValue({ id: "newer" });
    await githubIssueStateProjectionService.refresh(claim());
    expect(h.db.gitHubSyncRequest.findFirst).toHaveBeenCalledWith({
      where: {
        organizationId: org,
        kind: { not: GitHubSyncWorkKind.NotifyFailure },
        OR: [
          { payload: { path: ["artifactId"], equals: artifactId } },
          { payload: { path: ["command", "artifactId"], equals: artifactId } },
          {
            AND: [
              { payload: { path: ["repositoryId"], equals: "repository" } },
              { payload: { path: ["issueNumber"], equals: 1 } },
            ],
          },
        ],
      },
      select: { id: true },
    });
    expect(h.db.gitHubIssueMirror.updateMany).not.toHaveBeenCalled();
  });
  it("never rewrites Conflict or Unavailable records", async () => {
    h.db.$queryRaw.mockResolvedValue([]);
    await githubIssueStateProjectionService.refresh(claim());
    expect(h.db.gitHubIssueMirror.updateMany).not.toHaveBeenCalled();
    expect(h.db.$queryRaw.mock.calls[0][0].values).toContain(
      GitHubIssueSyncState.Pending
    );
  });
  it("does not scan unrelated issues for repository-level work", async () => {
    const request = claim();
    request.payload = { repositoryId: "repo" };
    await githubIssueStateProjectionService.refresh(request);
    expect(h.db.$queryRaw).not.toHaveBeenCalled();
  });
});
