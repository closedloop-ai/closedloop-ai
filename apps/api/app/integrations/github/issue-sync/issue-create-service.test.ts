import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubIssueSyncConfig: { findFirst: vi.fn() },
    user: { findFirst: vi.fn() },
    gitHubInstallationRepository: { findFirst: vi.fn() },
    artifact: { findFirst: vi.fn() },
    gitHubIssueMirror: { findFirst: vi.fn(), upsert: vi.fn() },
    gitHubSyncRequest: { updateMany: vi.fn() },
  },
  queue: {
    enqueue: vi.fn(),
    settle: vi.fn(),
    reschedule: vi.fn(),
    refreshBeforeWrite: vi.fn(),
  },
  credential: vi.fn(),
  octokit: vi.fn(),
  create: vi.fn(),
  read: vi.fn(),
  page: vi.fn(),
  import: vi.fn(),
  enqueueMutation: vi.fn(),
  events: [] as string[],
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));
vi.mock("@/lib/github/github-user-credential", () => ({
  resolveGitHubUserCredential: h.credential,
}));
vi.mock("@repo/github/user-token-auth", () => ({
  getUserTokenOctokit: h.octokit,
}));
vi.mock("@repo/github/issues", () => ({
  createRepositoryIssue: h.create,
  readRepositoryIssue: h.read,
  readRepositoryIssuePage: h.page,
}));
vi.mock("./import-issue", () => ({ importGitHubIssue: h.import }));
vi.mock("./issue-mutation-service", () => ({
  githubIssueMutationService: { enqueueMany: h.enqueueMutation },
}));

import { githubIssueCreateService } from "./issue-create-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const org = "00000000-0000-4000-8000-000000000001";
const artifactId = "00000000-0000-4000-8000-000000000002";
const repositoryId = "00000000-0000-4000-8000-000000000003";
const actorId = "00000000-0000-4000-8000-000000000004";
const input = { artifactId, repositoryId };
const claim = {
  id: "request",
  organizationId: org,
  actorId,
  claimGeneration: 2,
  payload: input,
  operationKey: "create",
} as unknown as GitHubSyncRequest;
const artifact = {
  id: artifactId,
  name: "Issue",
  status: "BACKLOG",
  assigneeId: null,
  slug: "ISS-1",
  organization: { slug: "acme" },
  document: { versions: [{ content: "Original body" }] },
};
const remote = {
  node_id: "I_1",
  number: 1,
  html_url: "https://github.com/acme/repo/issues/1",
  title: "Issue",
  body: "Body",
  updated_at: "2026-12-04T00:00:00Z",
};
beforeEach(() => {
  vi.resetAllMocks();
  h.queue.refreshBeforeWrite.mockResolvedValue(true);
  h.events.length = 0;
  h.db.gitHubIssueSyncConfig.findFirst.mockResolvedValue({ enabled: true });
  h.db.user.findFirst.mockResolvedValue({ id: actorId });
  h.db.gitHubInstallationRepository.findFirst.mockResolvedValue({
    id: repositoryId,
    owner: "acme",
    name: "repo",
  });
  h.db.artifact.findFirst.mockResolvedValue(artifact);
  h.db.gitHubIssueMirror.findFirst.mockResolvedValue(null);
  h.db.gitHubSyncRequest.updateMany.mockImplementation(() => {
    h.events.push("armed");
    return Promise.resolve({ count: 1 });
  });
  h.credential.mockResolvedValue({
    ok: true,
    credential: { token: "user-token", githubUserId: "123", login: "actor" },
  });
  h.octokit.mockReturnValue({});
  h.create.mockImplementation(() => {
    h.events.push("create");
    return Promise.resolve({
      status: GitHubProviderResultStatus.Success,
      value: remote,
    });
  });
  h.queue.enqueue.mockResolvedValue({ id: "request" });
});
describe("native ISS publication", () => {
  it("persists intent before the provider side effect and binds the existing native ISS", async () => {
    await githubIssueCreateService.execute(claim);
    expect(h.events.slice(0, 2)).toEqual(["armed", "create"]);
    expect(h.octokit).toHaveBeenCalledWith("user-token");
    expect(h.create).toHaveBeenCalledWith(
      {},
      { owner: "acme", repo: "repo" },
      expect.objectContaining({
        title: "Issue",
        body: expect.stringContaining(
          `<!-- closedloop-issue:${org}:${artifactId} -->`
        ),
      })
    );
    expect(h.db.gitHubIssueMirror.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          organizationId: org,
          artifactId,
          repositoryId,
          nodeId: "I_1",
          state: GitHubIssueSyncState.Pending,
        }),
      })
    );
    expect(h.import).toHaveBeenCalledWith(
      org,
      repositoryId,
      remote,
      expect.objectContaining({
        defer: expect.any(Function),
        publishedFromNative: true,
      })
    );
  });
  it("records only the sent title and body as confirmed, then publishes the native status and assignee over the new issue", async () => {
    await githubIssueCreateService.execute(claim);
    expect(h.db.gitHubIssueMirror.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          confirmed: { title: "Issue", body: "Original body" },
        }),
      })
    );
    expect(h.enqueueMutation).toHaveBeenCalledWith(org, [artifactId], actorId);
  });
  it("recovers an ambiguous provider success by marker across durable pages without another POST", async () => {
    const attempted = {
      ...claim,
      payload: {
        ...input,
        createAttempted: true,
        scanPage: 2,
        publisherGithubUserId: "123",
      },
    };
    h.page.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: {
        issues: [
          {
            ...remote,
            body: `Content\n<!-- closedloop-issue:${org}:${artifactId} -->`,
            user: { id: 123 },
          },
        ],
        nextPage: undefined,
      },
    });
    await githubIssueCreateService.execute(attempted);
    expect(h.create).not.toHaveBeenCalled();
    expect(h.page).toHaveBeenCalledWith(
      {},
      { owner: "acme", repo: "repo" },
      2,
      undefined
    );
    expect(h.import).toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalledWith(attempted);
  });
  it("scans only issues updated since the attempt and stops after one full pass, waiting for an admin retry", async () => {
    const attempted = {
      ...claim,
      payload: {
        ...input,
        createAttempted: true,
        createAttemptedAt: "2026-12-04T00:10:00.000Z",
      },
    };
    h.page.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: { issues: [], nextPage: undefined },
    });
    await githubIssueCreateService.execute(attempted);
    expect(h.page).toHaveBeenCalledWith(
      {},
      { owner: "acme", repo: "repo" },
      1,
      "2026-12-04T00:09:00.000Z"
    );
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      attempted,
      GitHubSyncRequestReason.IssueCreateOutcomeUnconfirmed
    );
    expect(h.db.gitHubSyncRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          payload: { ...input, createAttempted: false, scanPage: 1 },
          nextAttemptAt: new Date("9999-12-31T00:00:00.000Z"),
        },
      })
    );
    expect(h.create).not.toHaveBeenCalled();
  });
  it("continues to the next page without parking while the bounded scan has more", async () => {
    const attempted = {
      ...claim,
      payload: {
        ...input,
        createAttempted: true,
        createAttemptedAt: "2026-12-04T00:10:00.000Z",
      },
    };
    h.page.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: { issues: [], nextPage: 2 },
    });
    await githubIssueCreateService.execute(attempted);
    expect(h.queue.reschedule).not.toHaveBeenCalled();
    expect(h.db.gitHubSyncRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payload: expect.objectContaining({ scanPage: 2 }),
          lastError: null,
        }),
      })
    );
  });
  it("does not publish using a stale actor grant and never obtains installation credentials", async () => {
    h.credential.mockResolvedValue({ ok: false, denial: "revoked" });
    await githubIssueCreateService.execute(claim);
    expect(h.create).not.toHaveBeenCalled();
    expect(h.octokit).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      claim,
      GitHubSyncRequestReason.PublicationRevoked,
      300
    );
  });
  it("does not POST after losing the claim generation", async () => {
    h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 0 });
    await githubIssueCreateService.execute(claim);
    expect(h.create).not.toHaveBeenCalled();
    expect(h.db.gitHubIssueMirror.upsert).not.toHaveBeenCalled();
  });
  it("rejects linking a GitHub pull request as an ISS source", async () => {
    h.read.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: { ...remote, pull_request: {} },
    });
    const link = { ...claim, payload: { ...input, issueNumber: 1 } };
    await githubIssueCreateService.execute(link);
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      link,
      GitHubSyncRequestReason.PullRequestIsNotIssue,
      300
    );
    expect(h.db.gitHubIssueMirror.upsert).not.toHaveBeenCalled();
  });
  it("refuses a source already linked to another native ISS", async () => {
    h.db.gitHubIssueMirror.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ artifactId: "another" });
    await githubIssueCreateService.execute(claim);
    expect(h.db.gitHubIssueMirror.upsert).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      claim,
      GitHubSyncRequestReason.IssueAlreadyLinked,
      300
    );
  });
  it("does not export an unrelated native record with no primary connected repository", async () => {
    await githubIssueCreateService.enqueueNewIssue(org, actorId, artifactId, {
      repositories: [],
      source: "none",
    });
    expect(h.queue.enqueue).not.toHaveBeenCalled();
  });
  it("refuses a foreign-org native ISS before credential acquisition", async () => {
    const foreign = { ...artifact, organizationId: "other" };
    h.db.artifact.findFirst.mockImplementation(({ where }) =>
      where.organizationId === undefined ||
      where.organizationId === foreign.organizationId
        ? foreign
        : null
    );
    await githubIssueCreateService.execute(claim);
    expect(h.credential).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
  });
  it.each([
    GitHubProviderResultStatus.ProviderPermissionFiltered,
    GitHubProviderResultStatus.ProviderRateLimit,
  ])(
    "retries a definitely rejected create after the original actor's grant or rate window recovers: %s",
    async (status) => {
      h.create.mockResolvedValueOnce({ status });
      await githubIssueCreateService.execute(claim);
      const retryPayload =
        h.db.gitHubSyncRequest.updateMany.mock.calls.at(-1)?.[0].data.payload;
      expect(retryPayload).toMatchObject({
        createAttempted: false,
        scanPage: 1,
      });
      await githubIssueCreateService.execute({
        ...claim,
        payload: retryPayload,
      });
      expect(h.create).toHaveBeenCalledTimes(2);
      expect(h.page).not.toHaveBeenCalled();
    }
  );
  it("keeps ambiguous create failures observation-only", async () => {
    h.create.mockResolvedValueOnce({
      status: GitHubProviderResultStatus.ProviderUnavailable,
    });
    await githubIssueCreateService.execute(claim);
    expect(
      h.db.gitHubSyncRequest.updateMany.mock.calls.filter(
        ([input]) => input.data.payload?.createAttempted === false
      )
    ).toHaveLength(0);
  });
});
