import { IssueStatus } from "@repo/api/src/types/document";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubIssueMirror: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
  },
  enqueue: vi.fn(),
  enqueueOne: vi.fn(),
}));
vi.mock("@repo/database", () => ({
  Prisma: { DbNull: "DbNull" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("./request-queue", () => ({
  githubSyncRequestQueue: {
    enqueueLatestMany: h.enqueue,
    enqueueLatest: h.enqueueOne,
  },
}));

import { githubIssueMutationService } from "./issue-mutation-service";

const org = "org";
const actor = "actor";
const row = (id: string) => ({
  id: `mirror-${id}`,
  artifactId: id,
  repositoryId: "repo",
  confirmed: { milestone: 7, status: IssueStatus.Todo },
  artifact: {
    name: "Issue",
    status: IssueStatus.Done,
    assigneeId: null,
    document: { versions: [{ content: "Full native body" }] },
    tagArtifacts: [{ tag: { name: "bug" } }],
  },
});
beforeEach(() => {
  vi.clearAllMocks();
  h.db.gitHubIssueMirror.findMany.mockImplementation(({ where }) =>
    where.artifactId.in.map(row)
  );
});
describe("batched native issue publication intake", () => {
  it("snapshots changed native values and original actor in a single durable queue batch", async () => {
    await githubIssueMutationService.enqueueMany(
      org,
      ["issue-1", "issue-2"],
      actor
    );
    expect(h.db.gitHubIssueMirror.findMany).toHaveBeenCalledTimes(1);
    expect(h.enqueue).toHaveBeenCalledWith(
      org,
      expect.arrayContaining([
        expect.objectContaining({
          actorId: actor,
          payload: {
            artifactId: "issue-1",
            base: { milestone: 7, status: IssueStatus.Todo },
            desired: {
              title: "Issue",
              status: IssueStatus.Done,
              assigneeId: null,
              body: "Full native body",
              labels: ["bug"],
            },
          },
        }),
      ])
    );
    expect(h.db.gitHubIssueMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: org,
          conflict: { equals: "DbNull" },
        }),
        data: { state: GitHubIssueSyncState.Pending },
      })
    );
  });
  it("uses three bounded snapshot and queue batches for 500 changes rather than per-ISS calls", async () => {
    await githubIssueMutationService.enqueueMany(
      org,
      Array.from({ length: 500 }, (_, index) => `issue-${index}`),
      actor
    );
    expect(h.db.gitHubIssueMirror.findMany).toHaveBeenCalledTimes(3);
    expect(h.enqueue).toHaveBeenCalledTimes(3);
    expect(
      h.db.gitHubIssueMirror.findMany.mock.calls.map(
        ([input]) => input.where.artifactId.in.length
      )
    ).toEqual([200, 200, 100]);
  });
  it("does no sync work for an unchanged native selection", async () => {
    await githubIssueMutationService.enqueueMany(org, [], actor);
    expect(h.db.gitHubIssueMirror.findMany).not.toHaveBeenCalled();
    expect(h.enqueue).not.toHaveBeenCalled();
  });
  it("keeps tenant and source-access predicates in the batched intake query", async () => {
    await githubIssueMutationService.enqueueMany(org, ["issue-1"], actor);
    expect(
      h.db.gitHubIssueMirror.findMany.mock.calls[0][0].where
    ).toMatchObject({
      organizationId: org,
      organization: { githubIssueSyncConfig: { enabled: true } },
      AND: [
        {
          sourceAccessLostAt: null,
          repository: {
            removedAt: null,
            installation: { organizationId: org },
          },
        },
      ],
    });
  });
});
describe("single native issue publication intake", () => {
  it("builds the same publish intent as the batched path", async () => {
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue(row("issue-1"));
    await githubIssueMutationService.enqueue(org, "issue-1", actor);
    await githubIssueMutationService.enqueueMany(org, ["issue-1"], actor);
    expect(h.enqueueOne).toHaveBeenCalledWith(
      org,
      h.enqueue.mock.calls[0][1][0]
    );
    expect(h.db.gitHubIssueMirror.findFirst.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        select: h.db.gitHubIssueMirror.findMany.mock.calls[0][0].select,
      })
    );
  });
  it("omits the actor when the change has no original actor", async () => {
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue(row("issue-1"));
    await githubIssueMutationService.enqueue(org, "issue-1", null);
    expect(h.enqueueOne).toHaveBeenCalledWith(
      org,
      expect.objectContaining({ actorId: undefined })
    );
  });
  it("queues nothing for an invisible mirror", async () => {
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue(null);
    await githubIssueMutationService.enqueue(org, "issue-1", actor);
    expect(h.enqueueOne).not.toHaveBeenCalled();
    expect(h.db.gitHubIssueMirror.updateMany).not.toHaveBeenCalled();
  });
});
