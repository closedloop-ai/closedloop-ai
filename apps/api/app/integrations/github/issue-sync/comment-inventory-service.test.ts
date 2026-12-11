import type { GitHubSyncRequest, Prisma } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { statusIds } from "@/__tests__/support/integrations/github/status-mapping.test-fixtures";

const h = vi.hoisted(() => ({
  depth: 0,
  db: {
    gitHubIssueMirror: { findFirst: vi.fn() },
    gitHubIssueCommentMirror: { findMany: vi.fn() },
    gitHubSyncRequest: { updateMany: vi.fn() },
  },
  acquire: vi.fn(),
  read: vi.fn(),
  pages: vi.fn(),
  import: vi.fn(),
  queue: { settle: vi.fn(), reschedule: vi.fn() },
}));
vi.mock("@repo/database", () => ({
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: async (fn: (db: typeof h.db) => unknown) => {
      h.depth += 1;
      try {
        return await fn(h.db);
      } finally {
        h.depth -= 1;
      }
    },
  }),
}));
vi.mock("@/lib/github/installation-client", () => ({
  acquireInstallationClient: h.acquire,
}));
vi.mock("@repo/github/pull-request-comment-pages", () => ({
  readPullRequestIssueCommentPages: h.pages,
}));
vi.mock("./comment-import-service", () => ({
  githubIssueCommentImportService: { import: h.import },
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));

import { githubIssueCommentInventoryService as service } from "./comment-inventory-service";
import { GitHubSyncWorkKind } from "./work-kind";

const source = {
  id: 771_101,
  node_id: "C_real",
  body: "Earlier snapshot",
  html_url: "https://github.com/acme/repo/issues/7#issuecomment-771101",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-04T00:00:00Z",
  user: { id: 42, login: "original" },
};
function mirror() {
  return {
    id: statusIds.mirror,
    artifactId: statusIds.artifact,
    number: 7,
    comments: [],
    repository: {
      owner: "acme",
      name: "repo",
      installation: { installationId: "77" },
    },
  };
}
function claim(payload: Prisma.JsonObject): GitHubSyncRequest {
  return {
    id: statusIds.user,
    organizationId: statusIds.organization,
    actorId: null,
    subjectKey: statusIds.repository,
    operationKey: "comment-event",
    kind: GitHubSyncWorkKind.CommentEvent,
    payload,
    claimGeneration: 2,
    claimedAt: new Date(),
    attempts: 1,
    nextAttemptAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    lastError: null,
  };
}
function event(deleted = false) {
  return claim({
    repositoryId: statusIds.repository,
    issueNumber: 7,
    comment: source,
    deleted,
  });
}
function inventory() {
  return claim({ artifactId: statusIds.artifact, page: 1, historical: true });
}
function stored(body: string, observedAt = new Date(source.updated_at)) {
  return {
    providerId: String(source.id),
    observedAt,
    source: { body, publishedBody: body },
    comment: { deletedAt: null },
  };
}

beforeEach(() => {
  h.depth = 0;
  h.db.gitHubIssueMirror.findFirst.mockImplementation(({ where }) =>
    Promise.resolve(
      where.organizationId === undefined ||
        where.organizationId === statusIds.organization
        ? mirror()
        : null
    )
  );
  h.db.gitHubIssueCommentMirror.findMany.mockResolvedValue([]);
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.acquire.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: { rest: { issues: { getComment: h.read } } },
  });
  h.read.mockResolvedValue({ data: source });
  h.pages.mockResolvedValue({ items: [source], complete: true });
});

describe("authoritative GitHub comment webhooks", () => {
  it("uses the current provider body rather than an out-of-order signed snapshot, outside any DB transaction", async () => {
    const current = {
      ...source,
      body: "Current GitHub edit",
      updated_at: "2026-12-04T00:00:01Z",
    };
    h.read.mockImplementation(() => {
      expect(h.depth).toBe(0);
      return Promise.resolve({ data: current });
    });
    await service.applyEvent(event());
    expect(h.read).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      comment_id: source.id,
    });
    expect(h.import).toHaveBeenCalledWith(
      statusIds.organization,
      statusIds.artifact,
      current,
      { historical: false, deleted: false, publicationIdentitySource: source }
    );
    expect(h.queue.settle).toHaveBeenCalledOnce();
  });
  it("uses the latest live body for a second distinct edit in the same provider second", async () => {
    const current = { ...source, body: "Second edit within the same second" };
    h.read.mockResolvedValue({ data: current });
    await service.applyEvent(event());
    expect(h.import.mock.calls[0][2]).toEqual(current);
  });
  it("retains signed deletion handling without GET and does not infer a deletion from 404", async () => {
    const deleted = event(true);
    await service.applyEvent(deleted);
    expect(h.acquire).not.toHaveBeenCalled();
    expect(h.read).not.toHaveBeenCalled();
    expect(h.import).toHaveBeenCalledWith(
      statusIds.organization,
      statusIds.artifact,
      source,
      { historical: false, deleted: true }
    );
  });
  it("settles a stale edit after a native tombstone without trying to resurrect or re-read it", async () => {
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue({
      ...mirror(),
      comments: [{ id: "tombstone" }],
    });
    await service.applyEvent(event());
    expect(h.acquire).not.toHaveBeenCalled();
    expect(h.import).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalledOnce();
  });
  it("does not apply the raw edit or tombstone an unknown comment when the current read is missing", async () => {
    h.read.mockRejectedValue({ status: 404 });
    await service.applyEvent(event());
    expect(h.import).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalled();
  });
  it("preserves the provider retry delay and never applies an unrelated comment ID", async () => {
    h.read.mockRejectedValue({
      status: 429,
      response: { headers: { "retry-after": "45" } },
    });
    const request = event();
    await service.applyEvent(request);
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      request,
      GitHubProviderResultStatus.ProviderRateLimit,
      45
    );
    h.read.mockResolvedValue({ data: { ...source, id: source.id + 1 } });
    await service.applyEvent(event());
    expect(h.import).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("cannot read a foreign organization's comment through the native target lookup", async () => {
    await service.applyEvent({
      ...event(),
      organizationId: statusIds.foreignOrganization,
    });
    expect(h.acquire).not.toHaveBeenCalled();
    expect(h.import).not.toHaveBeenCalled();
  });
});

describe("bounded comment inventory", () => {
  it("imports an ordinary provider page with one baseline read and no per-comment GET", async () => {
    const other = { ...source, id: source.id + 1, node_id: "C_other" };
    h.pages.mockResolvedValue({ items: [source, other], complete: true });
    await service.execute(inventory());
    expect(h.db.gitHubIssueCommentMirror.findMany).toHaveBeenCalledOnce();
    expect(h.read).not.toHaveBeenCalled();
    expect(h.import).toHaveBeenCalledTimes(2);
    expect(h.queue.settle).toHaveBeenCalledOnce();
  });
  it("rechecks only the equal-stamp changed row and applies its current body, not the stale page", async () => {
    const other = { ...source, id: source.id + 1, node_id: "C_other" };
    h.pages.mockResolvedValue({ items: [source, other], complete: true });
    h.db.gitHubIssueCommentMirror.findMany.mockResolvedValue([
      stored("Already observed current body"),
    ]);
    const current = { ...source, body: "Latest current body" };
    h.read.mockImplementation(() => {
      expect(h.depth).toBe(0);
      return Promise.resolve({ data: current });
    });
    await service.execute(inventory());
    expect(h.read).toHaveBeenCalledOnce();
    expect(h.read).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      comment_id: source.id,
    });
    expect(h.import).toHaveBeenCalledWith(
      statusIds.organization,
      statusIds.artifact,
      current,
      { historical: true }
    );
    expect(h.import).toHaveBeenCalledWith(
      statusIds.organization,
      statusIds.artifact,
      other,
      { historical: true }
    );
  });
  it("skips strictly older snapshots and tombstones without GET or native projection", async () => {
    h.db.gitHubIssueCommentMirror.findMany.mockResolvedValue([
      stored("Newer stored body", new Date("2026-12-04T00:00:01Z")),
    ]);
    await service.execute(inventory());
    expect(h.read).not.toHaveBeenCalled();
    expect(h.import).not.toHaveBeenCalled();
    h.db.gitHubIssueCommentMirror.findMany.mockResolvedValue([
      { ...stored("Deleted body"), comment: { deletedAt: new Date() } },
    ]);
    await service.execute(inventory());
    expect(h.read).not.toHaveBeenCalled();
    expect(h.import).not.toHaveBeenCalled();
  });
  it("does not advance the page or claim completion after the ambiguous row cannot be confirmed", async () => {
    h.db.gitHubIssueCommentMirror.findMany.mockResolvedValue([
      stored("Different stored body"),
    ]);
    h.pages.mockResolvedValue({ items: [source], complete: false });
    h.read.mockRejectedValue({ status: 503 });
    await service.execute(inventory());
    expect(h.import).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.db.gitHubSyncRequest.updateMany).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalled();
  });
  it("advances the existing page cursor after an unambiguous partial page", async () => {
    h.pages.mockResolvedValue({ items: [source], complete: false });
    await service.execute(inventory());
    expect(h.db.gitHubSyncRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payload: {
            artifactId: statusIds.artifact,
            page: 2,
            historical: true,
          },
        }),
      })
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("reschedules a failed provider page read with the provider's classification", async () => {
    h.pages.mockRejectedValue({ status: 503 });
    await service.execute(inventory());
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubProviderResultStatus.ProviderUnavailable,
      undefined
    );
    expect(h.import).not.toHaveBeenCalled();
  });
  it("lets a local import failure reach the worker instead of reading it as a provider outage", async () => {
    const failure = new Error(
      "GitHub comment belongs to a different source issue"
    );
    h.import.mockRejectedValue(failure);
    await expect(service.execute(inventory())).rejects.toBe(failure);
    expect(h.queue.reschedule).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
});
