import {
  GitHubIssueSyncState,
  GitHubSyncConflictChoice,
} from "@repo/api/src/types/github-issue-sync";
import type * as database from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { statusIds } from "@/__tests__/support/integrations/github/status-mapping.test-fixtures";
import { ThreadChangeKind } from "@/app/comments/service/comment-thread-signal";
import { GitHubSyncWorkKind } from "./work-kind";

const state = vi.hoisted(() => ({
  originalActor: "original-author",
  validLease: true,
  pendingBody: "Local edit",
  pending: true,
  remoteDeleted: false,
  mappingSource: {
    actorId: "original-author",
    githubUserId: "42",
    publishedBody: "Base body",
  },
  writes: [] as { kind: string; args: unknown }[],
  order: [] as string[],
  signal: vi.fn(),
}));
vi.mock("./request-queue", () => ({
  githubSyncRequestQueue: { reschedule: vi.fn() },
}));
vi.mock("@/app/comments/service/comment-command-pipeline", () => ({
  commitThreadChanges: (...args: unknown[]) => state.signal(...args),
}));
vi.mock("@repo/database", async (original) => {
  const actual = await original<typeof database>();
  const db = {
    $executeRaw: () => {
      state.order.push("conflict-lock");
      return Promise.resolve(1);
    },
    $queryRaw: () => {
      state.order.push("comment-lock");
      return Promise.resolve([]);
    },
    gitHubSyncRequest: {
      updateMany: ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: unknown;
      }) => {
        state.order.push("queue");
        state.writes.push({ kind: "queue", args: { where, data } });
        return Promise.resolve({
          count: where.claimedAt !== undefined && !state.validLease ? 0 : 1,
        });
      },
      findFirst: () =>
        Promise.resolve(
          state.pending
            ? {
                actorId: state.originalActor,
                payload: {
                  commentId: statusIds.user,
                  body: state.pendingBody,
                  operation: "update",
                },
              }
            : null
        ),
      deleteMany: (args: unknown) => {
        state.writes.push({ kind: "delete", args });
        return Promise.resolve({ count: 1 });
      },
    },
    gitHubIssueMirror: {
      findFirst: ({ where }: { where: { organizationId?: string } }) =>
        Promise.resolve(
          where.organizationId !== undefined &&
            where.organizationId !== statusIds.organization
            ? null
            : {
                id: statusIds.mirror,
                conflict: {
                  [`comment:${statusIds.user}`]: {
                    local: { body: "Local edit", deleted: false },
                    remote: {
                      body: "Remote edit",
                      deleted: state.remoteDeleted,
                    },
                  },
                  title: { local: "Local title", remote: "Remote title" },
                },
              }
        ),
      updateMany: (args: unknown) => {
        state.writes.push({ kind: "issue", args });
        return Promise.resolve({ count: 1 });
      },
    },
    gitHubIssueCommentMirror: {
      findFirst: () =>
        Promise.resolve({
          id: "mapping",
          source: state.mappingSource,
          comment: { threadId: "thread", authorId: state.originalActor },
        }),
      updateMany: (args: unknown) => {
        state.writes.push({ kind: "mapping", args });
        return Promise.resolve({ count: 1 });
      },
    },
    comment: {
      updateMany: (args: unknown) => {
        state.writes.push({ kind: "native", args });
        return Promise.resolve({ count: 1 });
      },
    },
  };
  return {
    ...actual,
    withDb: Object.assign((fn: (db: unknown) => unknown) => fn(db), {
      tx: (fn: (db: unknown) => unknown) => fn(db),
    }),
  };
});

import { githubIssueCommentConflictService as service } from "./comment-conflict-service";

const choices = {
  [`comment:${statusIds.user}`]: GitHubSyncConflictChoice.Local,
};
const claim = {
  id: statusIds.project,
  organizationId: statusIds.organization,
  subjectKey: statusIds.repository,
  operationKey: "comment",
  kind: GitHubSyncWorkKind.PublishComment,
  actorId: "original-author",
  payload: {},
  attempts: 1,
  claimGeneration: 1,
  claimedAt: new Date(),
  nextAttemptAt: new Date(),
  createdAt: new Date(),
  updatedAt: new Date(),
  lastError: null,
} satisfies database.GitHubSyncRequest;
beforeEach(() => {
  Object.assign(state, {
    validLease: true,
    pendingBody: "Local edit",
    pending: true,
    remoteDeleted: false,
    writes: [],
    order: [],
  });
});
describe("shared comment conflict resolution", () => {
  it("fences conflict receipts by lease as well as generation", async () => {
    state.validLease = false;
    await service.record(
      claim,
      statusIds.user,
      statusIds.artifact,
      { body: "Local edit", deleted: false },
      { body: "Remote edit", deleted: false }
    );
    expect(state.order).toEqual(["conflict-lock", "queue"]);
    expect(state.writes.some((write) => write.kind === "issue")).toBe(false);
  });
  it("preserves other issue conflicts when recording a comment divergence", async () => {
    await service.record(
      claim,
      statusIds.user,
      statusIds.artifact,
      { body: "Local edit", deleted: false },
      { body: "Remote edit", deleted: false }
    );
    expect(
      state.writes.find((write) => write.kind === "issue")?.args
    ).toMatchObject({
      data: {
        state: GitHubIssueSyncState.Conflict,
        conflict: { title: { local: "Local title", remote: "Remote title" } },
      },
    });
  });
  it("rejects stale choices before writing when a newer local edit was queued", async () => {
    state.pendingBody = "Newer local edit";
    expect(
      await service.resolveQueuedConflicts(
        statusIds.organization,
        "resolver",
        statusIds.artifact,
        choices
      )
    ).toBe(false);
    expect(state.writes).toEqual([]);
  });
  it("does not replace the original publisher with the person resolving the conflict", async () => {
    expect(
      await service.resolveQueuedConflicts(
        statusIds.organization,
        "resolver",
        statusIds.artifact,
        choices
      )
    ).toBe(true);
    expect(
      state.writes.find((write) => write.kind === "queue")?.args
    ).toMatchObject({ data: { claimGeneration: { increment: 1 } } });
    expect(
      state.writes.some((write) =>
        JSON.stringify(write.args).includes('"actorId":"resolver"')
      )
    ).toBe(false);
    expect(
      state.writes.find((write) => write.kind === "mapping")?.args
    ).toMatchObject({
      data: {
        source: {
          actorId: "original-author",
          githubUserId: "42",
          publishedBody: "Remote edit",
        },
      },
    });
  });
  it("recreates a deleted source comment through the same native identity after choosing local", async () => {
    state.remoteDeleted = true;
    expect(
      await service.resolveQueuedConflicts(
        statusIds.organization,
        "resolver",
        statusIds.artifact,
        choices
      )
    ).toBe(true);
    expect(
      state.writes.filter((write) => write.kind === "mapping").at(-1)?.args
    ).toMatchObject({
      data: {
        providerId: null,
        providerNodeId: null,
        source: { actorId: "original-author", createAttempted: false },
      },
    });
  });
  it("publishes a native thread signal after choosing the source value without making a provider echo", async () => {
    expect(
      await service.resolveQueuedConflicts(
        statusIds.organization,
        "resolver",
        statusIds.artifact,
        { [`comment:${statusIds.user}`]: GitHubSyncConflictChoice.Github }
      )
    ).toBe(true);
    expect(
      state.writes.find((write) => write.kind === "native")?.args
    ).toMatchObject({
      data: { plainText: "Remote edit", revision: { increment: 1 } },
    });
    expect(state.signal).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        outboundSyncProvider: null,
        changes: [{ threadId: "thread", kind: ThreadChangeKind.Updated }],
      })
    );
    expect(state.writes.some((write) => write.kind === "delete")).toBe(true);
  });
  it("cannot resolve a foreign organization's issue", async () => {
    expect(
      await service.resolveQueuedConflicts(
        statusIds.foreignOrganization,
        "resolver",
        statusIds.artifact,
        choices
      )
    ).toBe(false);
    expect(state.writes).toEqual([]);
  });
  it("cannot queue a local choice after the original publication request disappeared", async () => {
    state.pending = false;
    expect(
      await service.resolveQueuedConflicts(
        statusIds.organization,
        "resolver",
        statusIds.artifact,
        choices
      )
    ).toBe(false);
    expect(state.writes).toEqual([]);
  });
});
