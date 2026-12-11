import { GitHubIssueRelationLane } from "@repo/api/src/types/github-issue-sync";
import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  notify: vi.fn(),
  project: vi.fn(),
  db: {
    $executeRaw: vi.fn(),
    gitHubIssueMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
    gitHubSyncRequest: { updateMany: vi.fn() },
    pullRequestDetail: { findMany: vi.fn() },
    artifactLink: { findFirst: vi.fn(), upsert: vi.fn() },
  },
  acquire: vi.fn(),
  read: vi.fn(),
  queue: { reschedule: vi.fn(), settle: vi.fn() },
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@/lib/github/installation-client", () => ({
  acquireInstallationClient: h.acquire,
}));
vi.mock("@repo/github/issue-relations", () => ({
  readIssueRelationsPage: h.read,
}));
vi.mock("./issue-relation-projection", () => ({
  projectGitHubIssueRelations: h.project,
}));
vi.mock("@/app/notifications/service/github-sync-events", () => ({
  githubSyncNotificationService: { activity: h.notify },
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));

import { githubIssueRelationsService } from "./issue-relations-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const org = "00000000-0000-4000-8000-000000000001";
const artifactId = "00000000-0000-4000-8000-000000000002";
const mirror = {
  id: "mirror",
  artifactId,
  nodeId: "I_1",
  relations: {},
  repository: { installation: { installationId: 5 } },
};
const claim = {
  id: "request",
  organizationId: org,
  claimGeneration: 4,
  payload: {
    artifactId,
    lane: GitHubIssueRelationLane.ClosingPullRequests,
    nodes: [],
  },
} as unknown as GitHubSyncRequest;
beforeEach(() => {
  vi.resetAllMocks();
  h.project.mockResolvedValue({});
  h.db.gitHubIssueMirror.findFirst.mockResolvedValue(mirror);
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.db.pullRequestDetail.findMany.mockResolvedValue([]);
  h.acquire.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: {},
  });
  h.read.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: {
      nodes: [
        {
          id: "PR1",
          url: "https://github.com/acme/repo/pull/1",
          headRefName: "fix/issue",
        },
      ],
      pageInfo: { hasNextPage: false, endCursor: null },
    },
  });
});
describe("issue relation checkpointing", () => {
  it("keeps source partial pages in the durable request and never publishes them as complete", async () => {
    h.read.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: {
        nodes: [{ id: "PR1" }],
        pageInfo: { hasNextPage: true, endCursor: "next" },
      },
    });
    await githubIssueRelationsService.execute(claim);
    expect(h.db.gitHubSyncRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "request",
          organizationId: org,
          claimGeneration: 4,
          claimedAt: claim.claimedAt,
        },
        data: expect.objectContaining({
          payload: expect.objectContaining({
            after: "next",
            nodes: [{ id: "PR1" }],
          }),
          claimedAt: null,
        }),
      })
    );
    expect(h.db.gitHubIssueMirror.updateMany).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("does not overwrite a later generation when an old worker finishes", async () => {
    h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 0 });
    await githubIssueRelationsService.execute(claim);
    expect(h.db.gitHubIssueMirror.updateMany).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("preserves other relation lanes and only publishes the complete merged source", async () => {
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue({
      ...mirror,
      relations: {
        linkedBranches: { complete: true, nodes: [{ id: "branch" }] },
      },
    });
    await githubIssueRelationsService.execute({
      ...claim,
      payload: { ...(claim.payload as object), nodes: [{ id: "PR0" }] },
    });
    expect(h.db.gitHubIssueMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          relations: {
            linkedBranches: { complete: true, nodes: [{ id: "branch" }] },
            closingPullRequests: {
              complete: true,
              nodes: [
                { id: "PR0" },
                {
                  id: "PR1",
                  url: "https://github.com/acme/repo/pull/1",
                  headRefName: "fix/issue",
                },
              ],
            },
          },
        },
      })
    );
    expect(h.queue.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        id: claim.id,
        claimGeneration: claim.claimGeneration,
      })
    );
  });
  it("retains rate-limit retry windows without erasing the last known data", async () => {
    h.read.mockResolvedValue({
      status: GitHubProviderResultStatus.ProviderRateLimit,
      retryAfterSeconds: 180,
    });
    await githubIssueRelationsService.execute(claim);
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      claim,
      GitHubProviderResultStatus.ProviderRateLimit,
      180
    );
    expect(h.db.gitHubIssueMirror.updateMany).not.toHaveBeenCalled();
  });
  it("does not acquire provider access for a foreign-org issue", async () => {
    const foreign = { ...mirror, organizationId: "foreign" };
    h.db.gitHubIssueMirror.findFirst.mockImplementation(({ where }) => {
      if (
        where.organizationId !== undefined &&
        where.organizationId !== foreign.organizationId
      ) {
        return null;
      }
      return foreign;
    });
    await githubIssueRelationsService.execute(claim);
    expect(h.acquire).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      claim,
      GitHubSyncRequestReason.IssueUnavailable,
      300
    );
  });
  it("notifies subscribers only for a changed completed source link set", async () => {
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue({
      ...mirror,
      relations: { closingPullRequests: { complete: true, nodes: [] } },
    });
    await githubIssueRelationsService.execute(claim);
    expect(h.notify).toHaveBeenCalledWith(
      h.db,
      expect.objectContaining({
        artifactId,
        isInitialImport: false,
        isEcho: false,
      })
    );
  });
  it("marks native publication echoes so the notification service suppresses duplicates", async () => {
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue({
      ...mirror,
      relations: { closingPullRequests: { complete: true, nodes: [] } },
    });
    await githubIssueRelationsService.execute({
      ...claim,
      payload: { ...(claim.payload as object), isEcho: true },
    });
    expect(h.notify).toHaveBeenCalledWith(
      h.db,
      expect.objectContaining({ isEcho: true })
    );
  });
  it("keeps initial relation backfill quiet", async () => {
    await githubIssueRelationsService.execute(claim);
    expect(h.notify).not.toHaveBeenCalled();
    expect(h.project).toHaveBeenCalled();
  });
});
