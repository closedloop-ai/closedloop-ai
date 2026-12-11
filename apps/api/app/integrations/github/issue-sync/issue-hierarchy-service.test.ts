import { GitHubIssueHierarchyLane } from "@repo/api/src/types/github-issue-sync";
import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubIssueMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
    gitHubSyncRequest: { findFirst: vi.fn(), updateMany: vi.fn() },
    gitHubInstallationRepository: { findFirst: vi.fn() },
    $executeRaw: vi.fn(),
  },
  acquire: vi.fn(),
  read: vi.fn(),
  project: vi.fn(),
  queue: { enqueue: vi.fn(), reschedule: vi.fn(), settle: vi.fn() },
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@repo/github/issue-hierarchy", () => ({
  readIssueHierarchyPage: h.read,
}));
vi.mock("@/lib/github/installation-client", () => ({
  acquireInstallationClient: h.acquire,
}));
vi.mock("./issue-hierarchy-projection", () => ({
  githubIssueHierarchyProjection: { project: h.project },
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));

import { githubIssueHierarchyService } from "./issue-hierarchy-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const org = "01900000-0000-7000-8000-000000000001";
const artifactId = "01900000-0000-7000-8000-000000000002";
const observedAt = new Date("2026-12-04T00:00:00Z");
const done = { hasNextPage: false, endCursor: null };
const mirror = {
  id: "mirror",
  nodeId: "I1",
  artifactId,
  url: "https://github.com/closedloop-ai/closedloop-ai/issues/1",
  observedAt,
  repository: { installation: { installationId: 123 } },
  relations: {
    closingPullRequests: { nodes: [{ id: "PR1" }], complete: true },
    hierarchy: { parent: { nodes: [{ id: "prior" }], complete: true } },
  },
};
function claim(payload: object = {}) {
  return {
    id: "01900000-0000-7000-8000-000000000003",
    organizationId: org,
    actorId: null,
    kind: "issue_hierarchy",
    operationKey: "operation",
    subjectKey: "repository",
    attempts: 2,
    claimGeneration: 3,
    nextAttemptAt: new Date(),
    claimedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    lastError: null,
    payload: JSON.parse(
      JSON.stringify({
        artifactId,
        lane: GitHubIssueHierarchyLane.Parent,
        ...payload,
      })
    ),
  } satisfies GitHubSyncRequest;
}
function checkpointPayload() {
  return h.db.gitHubSyncRequest.updateMany.mock.calls
    .filter(([input]) => input.data.payload)
    .at(-1)?.[0].data.payload;
}

beforeEach(() => {
  h.db.gitHubIssueMirror.findFirst.mockResolvedValue(mirror);
  h.db.gitHubSyncRequest.findFirst.mockResolvedValue({ id: "owned" });
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.acquire.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: { installationRead: true },
  });
  h.read.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: { nodes: [], pageInfo: done },
  });
  h.project.mockResolvedValue({ projected: true, unresolvedNodeIds: [] });
  h.db.gitHubInstallationRepository.findFirst.mockResolvedValue({
    id: "scoped-repository",
  });
});

describe("durable hierarchy source and graph convergence", () => {
  it("does not project or settle a partial provider page", async () => {
    h.read.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: {
        nodes: [{ id: "I2" }],
        pageInfo: { hasNextPage: true, endCursor: "next" },
      },
    });
    await githubIssueHierarchyService.execute(claim());
    expect(h.project).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(checkpointPayload()).toMatchObject({
      nodes: [{ id: "I2" }],
      after: "next",
      sourceComplete: false,
    });
  });
  it("checkpoints a completed source before projecting so retries do not repeat provider pages", async () => {
    await githubIssueHierarchyService.execute(claim());
    expect(checkpointPayload()).toMatchObject({
      sourceComplete: true,
      nodes: [],
    });
    const request = claim();
    request.payload = checkpointPayload();
    await githubIssueHierarchyService.execute(request);
    expect(h.read).toHaveBeenCalledOnce();
    expect(h.project).toHaveBeenCalledWith(
      org,
      mirror,
      GitHubIssueHierarchyLane.Parent,
      [],
      expect.objectContaining({ offset: 0, limit: 25, claim: request })
    );
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("preserves source data and unrelated PR lanes during provider permission failures", async () => {
    h.read.mockResolvedValue({
      status: GitHubProviderResultStatus.ProviderPermissionFiltered,
    });
    await githubIssueHierarchyService.execute(claim());
    expect(h.db.gitHubIssueMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          relations: {
            closingPullRequests: mirror.relations.closingPullRequests,
            hierarchy: {
              parent: {
                nodes: [{ id: "prior" }],
                complete: false,
                unavailableReason:
                  GitHubProviderResultStatus.ProviderPermissionFiltered,
              },
            },
          },
        },
      })
    );
    expect(h.project).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("starts over rather than combining pages from an older issue observation", async () => {
    await githubIssueHierarchyService.execute(
      claim({
        observedAt: "2026-12-03T00:00:00Z",
        nodes: [{ id: "old" }],
        after: "old-cursor",
      })
    );
    expect(h.read).not.toHaveBeenCalled();
    expect(checkpointPayload()).toMatchObject({
      nodes: [],
      sourceComplete: false,
      observedAt: observedAt.toISOString(),
    });
    expect(checkpointPayload().after).toBeUndefined();
  });
  it("imports unresolved in-scope issues while keeping graph projection pending", async () => {
    h.project.mockResolvedValue({
      projected: false,
      unresolvedNodeIds: ["I2"],
      reason: GitHubSyncRequestReason.RelatedIssueImportPending,
    });
    await githubIssueHierarchyService.execute(
      claim({
        sourceComplete: true,
        nodes: [
          {
            id: "I2",
            __typename: "Issue",
            number: 94,
            repository: { nameWithOwner: "closedloop-ai/closedloop-ai" },
          },
        ],
      })
    );
    expect(h.queue.enqueue).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        payload: { repositoryId: "scoped-repository", issueNumber: 94 },
      })
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.RelatedIssueImportPending,
      30
    );
  });
  it("does not import or invent a target from an unconnected repository", async () => {
    h.project.mockResolvedValue({
      projected: false,
      unresolvedNodeIds: ["I2"],
    });
    h.db.gitHubInstallationRepository.findFirst.mockImplementation(
      ({ where }) =>
        !where.installation.organizationId ||
        where.installation.organizationId === "other-org"
          ? { id: "other-org-repository" }
          : null
    );
    await githubIssueHierarchyService.execute(
      claim({
        sourceComplete: true,
        nodes: [
          {
            id: "I2",
            __typename: "Issue",
            number: 94,
            repository: { nameWithOwner: "other/private" },
          },
        ],
      })
    );
    expect(h.queue.enqueue).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("does not let an expired generation project a successor's graph snapshot", async () => {
    h.db.gitHubSyncRequest.findFirst.mockResolvedValue(null);
    await githubIssueHierarchyService.execute(
      claim({ sourceComplete: true, nodes: [] })
    );
    expect(h.project).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
});
