import { GitHubIssueRelationLane } from "@repo/api/src/types/github-issue-sync";
import { Result, Status } from "@repo/api/src/types/result";
import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubIssueMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
    pullRequestDetail: { findFirst: vi.fn() },
    user: { findFirst: vi.fn() },
    gitHubSyncRequest: { updateMany: vi.fn() },
  },
  credential: vi.fn(),
  client: vi.fn(),
  target: vi.fn(),
  readPr: vi.fn(),
  readRelations: vi.fn(),
  write: vi.fn(),
  notify: vi.fn(),
  queue: {
    settle: vi.fn(),
    reschedule: vi.fn(),
    refreshBeforeWrite: vi.fn(),
    enqueueLatest: vi.fn(),
  },
}));
vi.mock("@repo/database", () => ({
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@repo/github/user-token-auth", () => ({
  getUserTokenOctokit: h.client,
}));
vi.mock("@repo/github/issue-relations", () => ({
  readIssueLinkPullRequest: h.readPr,
  readIssueRelationsPage: h.readRelations,
  setIssueClosingPullRequest: h.write,
}));
vi.mock("@/lib/github/github-user-credential", () => ({
  resolveGitHubUserCredential: h.credential,
}));
vi.mock("./publication-target", () => ({
  verifyIssuePublicationTarget: h.target,
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));
vi.mock("@/app/notifications/service/github-sync-events", () => ({
  githubSyncNotificationService: { activity: h.notify },
}));

import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { githubIssuePullRequestService } from "./issue-pull-request-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const org = "01900000-0000-7000-8000-000000000001";
const artifactId = "01900000-0000-7000-8000-000000000002";
const prId = "01900000-0000-7000-8000-000000000003";
const actor = "01900000-0000-7000-8000-000000000004";
function claim(): GitHubSyncRequest {
  return {
    id: "request",
    organizationId: org,
    actorId: actor,
    operationKey: "issue-pr:1",
    subjectKey: "repo",
    kind: GitHubSyncWorkKind.PublishClosingPullRequest,
    claimGeneration: 3,
    attempts: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    nextAttemptAt: new Date(),
    claimedAt: new Date(),
    lastError: null,
    payload: { artifactId, pullRequestDetailId: prId, attached: true },
  };
}
const success = (nodes: object[], hasNextPage = false) => ({
  status: GitHubProviderResultStatus.Success,
  value: {
    nodes,
    pageInfo: { hasNextPage, endCursor: hasNextPage ? "next" : null },
  },
});
beforeEach(() => {
  vi.clearAllMocks();
  h.db.gitHubIssueMirror.findFirst.mockResolvedValue({
    nodeId: "I1",
    repositoryId: "repo",
    repository: { owner: "acme", name: "repo" },
  });
  h.db.pullRequestDetail.findFirst.mockResolvedValue({
    number: 1,
    title: "Fix issue",
    repository: { owner: "acme", name: "repo" },
    repositoryFullName: "acme/repo",
  });
  h.db.user.findFirst.mockResolvedValue({ id: actor });
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.credential.mockResolvedValue({
    ok: true,
    credential: { token: "actor-token" },
  });
  h.client.mockReturnValue({ originalActor: true });
  h.target.mockResolvedValue(true);
  h.readPr.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: { node_id: "PR1" },
  });
  h.readRelations.mockResolvedValue(success([]));
  h.write.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: {},
  });
  h.queue.refreshBeforeWrite.mockResolvedValue(true);
});
describe("original actor closing PR publication", () => {
  it("writes through the original actor and retains a durable readback checkpoint", async () => {
    await githubIssuePullRequestService.execute(claim());
    expect(h.credential).toHaveBeenCalledWith(
      expect.objectContaining({ userId: actor, organizationId: org })
    );
    expect(h.write).toHaveBeenCalledWith(
      { originalActor: true },
      expect.objectContaining({
        issueId: "I1",
        pullRequestId: "PR1",
        attached: true,
      })
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.db.gitHubSyncRequest.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payload: expect.objectContaining({
            mutated: true,
            awaitingObservation: true,
          }),
          claimedAt: null,
        }),
      })
    );
  });
  it("does not repeat an already observed source attachment", async () => {
    h.readRelations.mockResolvedValue(success([{ id: "PR1" }]));
    await githubIssuePullRequestService.execute(claim());
    expect(h.write).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
    expect(h.notify).not.toHaveBeenCalled();
  });
  it("does not settle an ignored mutation acknowledgement", async () => {
    const request = claim();
    request.payload = {
      ...(request.payload as object),
      mutated: true,
      awaitingObservation: true,
    };
    await githubIssuePullRequestService.execute(request);
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      request,
      GitHubSyncRequestReason.ProviderWriteNotObserved,
      5
    );
    expect(h.write).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("publishes a single native notification only once the attachment is observed", async () => {
    const request = claim();
    request.payload = {
      ...(request.payload as object),
      mutated: true,
      awaitingObservation: true,
    };
    h.readRelations.mockResolvedValue(success([{ id: "PR1" }]));
    await githubIssuePullRequestService.execute(request);
    expect(h.notify).toHaveBeenCalledWith(
      h.db,
      expect.objectContaining({ artifactId, actorId: actor })
    );
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        payload: expect.objectContaining({
          lane: GitHubIssueRelationLane.ClosingPullRequests,
          isEcho: true,
        }),
      })
    );
  });
  it("waits for all source pages before deciding an attachment is absent", async () => {
    h.readRelations.mockResolvedValue(success([{ id: "OTHER" }], true));
    await githubIssuePullRequestService.execute(claim());
    expect(h.write).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.db.gitHubSyncRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payload: expect.objectContaining({ after: "next" }),
        }),
      })
    );
  });
  it("stops before provider mutation when the original actor was revoked", async () => {
    h.db.user.findFirst.mockResolvedValue(null);
    await githubIssuePullRequestService.execute(claim());
    expect(h.client).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });
  it("does not acknowledge a replacement claim at the same generation", async () => {
    h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 0 });
    h.readRelations.mockResolvedValue(success([{ id: "PR1" }]));
    await githubIssuePullRequestService.execute(claim());
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.notify).not.toHaveBeenCalled();
  });
});
describe("closing PR enqueue source visibility", () => {
  const input = { pullRequestDetailId: prId, attached: true };
  it("reads the mirror through the source-visibility predicate", async () => {
    await githubIssuePullRequestService.enqueue(org, actor, artifactId, input);
    expect(h.db.gitHubIssueMirror.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: [sourceVisibleIssueMirrorWhere(org)],
          repository: { removedAt: null },
        }),
      })
    );
  });
  it("returns NotFound without queueing work for a restricted issue", async () => {
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue(null);
    const result = await githubIssuePullRequestService.enqueue(
      org,
      actor,
      artifactId,
      input
    );
    expect(result).toEqual(Result.err(Status.NotFound));
    expect(h.queue.enqueueLatest).not.toHaveBeenCalled();
    expect(h.db.gitHubIssueMirror.updateMany).not.toHaveBeenCalled();
  });
});
