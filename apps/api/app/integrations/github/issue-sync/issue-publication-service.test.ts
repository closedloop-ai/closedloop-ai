import { IssueStatus } from "@repo/api/src/types/document";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubIssueMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
    gitHubSyncRequest: { updateMany: vi.fn() },
    gitHubUserConnection: { findMany: vi.fn(), findFirst: vi.fn() },
    tagArtifact: { findMany: vi.fn() },
    artifact: { updateMany: vi.fn(), findFirst: vi.fn() },
    $executeRaw: vi.fn(),
  },
  version: vi.fn(),
  resetRoom: vi.fn(),
  credential: vi.fn(),
  client: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  target: vi.fn(),
  labels: vi.fn(),
  notify: vi.fn(),
  queue: { reschedule: vi.fn(), settle: vi.fn(), refreshBeforeWrite: vi.fn() },
}));
vi.mock("@repo/database", () => ({
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@repo/github/issues", async (original) => ({
  ...(await original<object>()),
  readRepositoryIssue: h.read,
  updateRepositoryIssue: h.write,
}));
vi.mock("@repo/github/user-token-auth", () => ({
  getUserTokenOctokit: h.client,
}));
vi.mock("@/lib/github/github-user-credential", () => ({
  resolveGitHubUserCredential: h.credential,
}));
vi.mock("@repo/github/pull-request-labels", () => ({
  ensureRepositoryLabelsExist: h.labels,
}));
vi.mock("./publication-target", () => ({
  verifyObservedIssuePublicationTarget: h.target,
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));
vi.mock("@/app/documents/document-version-service", () => ({
  documentVersionService: { createVersion: h.version },
}));
vi.mock("@/app/documents/room-utils", () => ({
  resetDocumentRoom: h.resetRoom,
}));
vi.mock("@/app/notifications/service/github-sync-events", () => ({
  githubSyncNotificationService: { activity: h.notify },
}));

import { githubIssuePublicationService } from "./issue-publication-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const org = "01900000-0000-7000-8000-000000000001";
const artifactId = "01900000-0000-7000-8000-000000000002";
const actor = "01900000-0000-7000-8000-000000000003";
const source = {
  node_id: "I1",
  title: "Old",
  body: "Body",
  state: "open",
  state_reason: null,
  status: null,
  labels: [],
  assignees: [],
  updated_at: "2026-12-04T10:00:00Z",
};
const base = {
  title: "Old",
  body: "Body",
  status: IssueStatus.Todo,
  labels: [],
  assigneeId: null,
};
const mirror = {
  id: "mirror",
  organizationId: org,
  artifactId,
  number: 1,
  repository: { owner: "acme", name: "repo" },
  organization: { slug: "acme" },
  artifact: { slug: "ISS-1" },
  source,
  confirmed: base,
  conflict: null,
};
function claim(): GitHubSyncRequest {
  return {
    id: "request",
    organizationId: org,
    actorId: actor,
    operationKey: `issue-write:${artifactId}`,
    subjectKey: "repo",
    kind: GitHubSyncWorkKind.PublishIssue,
    claimGeneration: 3,
    attempts: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    nextAttemptAt: new Date(),
    claimedAt: new Date(),
    lastError: null,
    payload: { artifactId, base, desired: { ...base, title: "Changed" } },
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  h.db.gitHubIssueMirror.findFirst.mockResolvedValue(mirror);
  h.db.gitHubIssueMirror.updateMany.mockResolvedValue({ count: 1 });
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.db.gitHubUserConnection.findMany.mockResolvedValue([]);
  h.db.tagArtifact.findMany.mockResolvedValue([]);
  h.credential.mockResolvedValue({
    ok: true,
    credential: { token: "actor-token" },
  });
  h.client.mockReturnValue({ originalActor: true });
  h.read.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: source,
  });
  h.target.mockResolvedValue(true);
  h.queue.refreshBeforeWrite.mockResolvedValue(true);
  h.labels.mockResolvedValue({ failed: [] });
  h.write.mockImplementation((_client, _target, changes) => ({
    status: GitHubProviderResultStatus.Success,
    value: {
      ...source,
      ...changes,
      state_reason: changes.stateReason ?? source.state_reason,
      labels: changes.labels ?? source.labels,
      assignees: (changes.assignees ?? []).map((login: string) => ({ login })),
    },
  }));
});
describe("original actor issue publication", () => {
  it("writes the GitHub side of a clean merge back to the native ISS in the same transaction", async () => {
    h.read.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: { ...source, body: "Remote body" },
    });
    h.db.artifact.findFirst.mockResolvedValue({
      id: artifactId,
      organizationId: org,
      slug: "ISS-1",
      document: { latestVersion: 2 },
    });
    await githubIssuePublicationService.execute(claim());
    expect(h.write).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        title: "Changed",
        body: expect.stringContaining("Remote body"),
      })
    );
    expect(h.version).toHaveBeenCalledWith(
      artifactId,
      org,
      actor,
      "Remote body",
      undefined,
      { sourceIssueImport: true, publishLatest: true }
    );
    expect(h.db.artifact.updateMany).not.toHaveBeenCalled();
    expect(h.resetRoom).toHaveBeenCalledWith(
      expect.objectContaining({ id: artifactId, latestVersion: 2 })
    );
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("leaves the native ISS alone when every published field came from it", async () => {
    await githubIssuePublicationService.execute(claim());
    expect(h.version).not.toHaveBeenCalled();
    expect(h.db.artifact.updateMany).not.toHaveBeenCalled();
  });
  it("publishes with the original human credential and an issue deep link", async () => {
    await githubIssuePublicationService.execute(claim());
    expect(h.credential).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: org, userId: actor })
    );
    expect(h.write).toHaveBeenCalledWith(
      { originalActor: true },
      { owner: "acme", repo: "repo", issueNumber: 1 },
      expect.objectContaining({
        title: "Changed",
        body: expect.stringContaining("/acme/documents/ISS-1"),
      })
    );
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("keeps an ignored write durable rather than confirming the requested value", async () => {
    h.write.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: source,
    });
    await githubIssuePublicationService.execute(claim());
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.ProviderWriteNotObserved,
      5
    );
    expect(h.db.gitHubIssueMirror.updateMany).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("reschedules a failed label publication exactly once without writing", async () => {
    h.labels.mockResolvedValue({ failed: ["bug"] });
    await githubIssuePublicationService.execute(claim());
    expect(h.queue.reschedule).toHaveBeenCalledTimes(1);
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.LabelPublicationFailed
    );
    expect(h.write).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("does not fall back to installation credentials after actor revocation", async () => {
    h.credential.mockResolvedValue({ ok: false, denial: "revoked" });
    await githubIssuePublicationService.execute(claim());
    expect(h.write).not.toHaveBeenCalled();
    expect(h.client).not.toHaveBeenCalled();
  });
  it("retains both conflicting titles and unrelated metadata conflicts", async () => {
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue({
      ...mirror,
      conflict: { milestone: { local: 1, remote: 2 } },
    });
    h.read.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: { ...source, title: "Remote" },
    });
    await githubIssuePublicationService.execute(claim());
    expect(h.write).not.toHaveBeenCalled();
    expect(h.db.gitHubIssueMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          state: GitHubIssueSyncState.Conflict,
          conflict: {
            milestone: { local: 1, remote: 2 },
            title: { local: "Changed", remote: "Remote" },
          },
        }),
      })
    );
  });
  it("never acknowledges a replacement lease with the same generation", async () => {
    const request = claim();
    h.db.gitHubSyncRequest.updateMany.mockImplementation(({ where }) => ({
      count: where.claimedAt === request.claimedAt ? 0 : 1,
    }));
    await githubIssuePublicationService.execute(request);
    expect(h.db.gitHubIssueMirror.updateMany).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("preserves provider assignees when the native primary assignee is unchanged", async () => {
    h.read.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: { ...source, assignees: [{ id: 99, login: "external" }] },
    });
    await githubIssuePublicationService.execute(claim());
    expect(h.write.mock.calls[0][2].assignees).toBeUndefined();
  });
  it("replaces only the mapped primary assignee and retains other provider assignees", async () => {
    const previous = "01900000-0000-7000-8000-000000000004";
    const next = "01900000-0000-7000-8000-000000000005";
    h.db.gitHubUserConnection.findMany.mockResolvedValue([
      { githubUserId: "10", userId: previous },
    ]);
    h.db.gitHubUserConnection.findFirst.mockImplementation(({ where }) => ({
      login: where.userId === previous ? "old" : "new",
    }));
    h.read.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: {
        ...source,
        assignees: [
          { id: 10, login: "old" },
          { id: 99, login: "external" },
        ],
      },
    });
    const request = claim();
    request.payload = {
      artifactId,
      base: { ...base, assigneeId: previous },
      desired: { ...base, assigneeId: next },
    };
    await githubIssuePublicationService.execute(request);
    expect(h.write.mock.calls[0][2].assignees).toEqual(["external", "new"]);
  });
  it("keeps non-core receipts and conflicts after a successful core write", async () => {
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue({
      ...mirror,
      confirmed: { ...base, milestone: 1 },
      conflict: { milestone: { local: 1, remote: 2 } },
    });
    await githubIssuePublicationService.execute(claim());
    expect(h.db.gitHubIssueMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          confirmed: expect.objectContaining({
            milestone: 1,
            title: "Changed",
          }),
          state: GitHubIssueSyncState.Conflict,
        }),
      })
    );
  });
  it("merges independent native and provider labels instead of replacing the provider set", async () => {
    const request = claim();
    request.payload = {
      artifactId,
      base: { ...base, labels: ["bug"] },
      desired: { ...base, labels: ["bug", "native"] },
    };
    h.read.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: { ...source, labels: [{ name: "bug" }, { name: "remote" }] },
    });
    await githubIssuePublicationService.execute(request);
    expect(h.write.mock.calls[0][2].labels).toEqual([
      "bug",
      "native",
      "remote",
    ]);
  });
});
