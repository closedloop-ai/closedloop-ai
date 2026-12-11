import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import type * as database from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { statusIds } from "@/__tests__/support/integrations/github/status-mapping.test-fixtures";

const state = vi.hoisted(() => ({
  existing: null as Record<string, unknown> | null,
  adopted: null as Record<string, unknown> | null,
  conflict: false,
  writes: [] as { kind: string; args: unknown }[],
  signal: vi.fn(),
  notify: vi.fn(),
  author: vi.fn(),
  adopt: vi.fn(),
}));
vi.mock("@/app/comments/service/comment-command-pipeline", () => ({
  commitThreadChanges: (...args: unknown[]) => state.signal(...args),
}));
vi.mock("@/app/notifications/service/comment", () => ({
  commentWritten: (...args: unknown[]) => state.notify(...args),
}));
vi.mock("@/app/comments/external-authors", () => ({
  resolveExternalGitHubAuthorInTransaction: (...args: unknown[]) => {
    state.author(...args);
    return Promise.resolve({ user: { id: "github-author" } });
  },
}));
vi.mock("./comment-publication-adoption", () => ({
  adoptPendingIssueCommentPublication: (...args: unknown[]) => {
    state.adopt(...args);
    return Promise.resolve(state.adopted);
  },
}));
vi.mock("./comment-conflict-service", () => ({
  githubIssueCommentConflictService: {
    preservePendingSourceEdit: () => Promise.resolve(state.conflict),
  },
}));
vi.mock("@repo/database", async (original) => {
  const actual = await original<typeof database>();
  const db = {
    $executeRaw: () => Promise.resolve(1),
    gitHubIssueMirror: {
      findFirst: ({ where }: { where: { organizationId?: string } }) =>
        Promise.resolve(
          where.organizationId !== undefined &&
            where.organizationId !== statusIds.organization
            ? null
            : { id: statusIds.mirror, repositoryId: statusIds.repository }
        ),
    },
    gitHubIssueCommentMirror: {
      findFirst: () => Promise.resolve(state.existing),
      updateMany: (args: unknown) => {
        state.writes.push({ kind: "echo", args });
        return Promise.resolve({ count: 1 });
      },
      upsert: (args: unknown) => {
        state.writes.push({ kind: "mapping", args });
        return Promise.resolve({ id: "mapping" });
      },
    },
    comment: {
      update: (args: unknown) => {
        state.writes.push({ kind: "native", args });
        return Promise.resolve({ id: statusIds.user, threadId: "thread" });
      },
    },
    commentThread: {
      create: (args: unknown) => {
        state.writes.push({ kind: "create", args });
        return Promise.resolve({
          id: "thread",
          comments: [{ id: statusIds.user }],
        });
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

import { githubIssueCommentImportService as service } from "./comment-import-service";

const source = {
  id: 771_101,
  node_id: "fixture-comment",
  body: "Remote edit",
  html_url:
    "https://github.com/closedloop-ai/closedloop-ai/issues/7711#issuecomment-771101",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-04T00:00:00Z",
  user: { id: 42, login: "original" },
};
function mapping() {
  return {
    id: "mapping",
    issueMirrorId: statusIds.mirror,
    commentId: statusIds.user,
    observedAt: null,
    source: {
      publishedBody: "Base body",
      actorId: "original-author",
      githubUserId: "42",
      createAttempted: true,
    },
    comment: { authorId: "original-author", deletedAt: null },
  };
}
beforeEach(() => {
  Object.assign(state, {
    existing: null,
    adopted: null,
    conflict: false,
    writes: [],
  });
});
describe("source comment projection", () => {
  it("imports live discussion through native Markdown storage, thread signals and existing notification policy", async () => {
    await service.import(statusIds.organization, statusIds.artifact, source, {
      historical: false,
    });
    expect(
      state.writes.find((write) => write.kind === "create")?.args
    ).toMatchObject({
      data: {
        artifactId: statusIds.artifact,
        comments: {
          create: {
            bodyFormat: CommentBodyFormat.Markdown,
            plainText: "Remote edit",
          },
        },
      },
    });
    expect(state.signal).toHaveBeenCalledOnce();
    expect(state.notify).toHaveBeenCalledOnce();
  });
  it("suppresses historical comment notifications while still projecting the thread", async () => {
    await service.import(statusIds.organization, statusIds.artifact, source, {
      historical: true,
    });
    expect(state.signal).toHaveBeenCalledOnce();
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("advances the exact provider baseline while retaining original publication identity", async () => {
    state.existing = mapping();
    await service.import(statusIds.organization, statusIds.artifact, source, {
      historical: false,
    });
    expect(
      state.writes.find((write) => write.kind === "mapping")?.args
    ).toMatchObject({
      update: {
        source: {
          actorId: "original-author",
          githubUserId: "42",
          createAttempted: true,
          publishedBody: "Remote edit",
        },
      },
    });
    expect(state.author).not.toHaveBeenCalled();
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("updates the adopted native comment instead of creating another comment or notification", async () => {
    state.adopted = mapping();
    const body = `Remote edit\n\n[View in ClosedLoop](https://app.closedloop.ai/org/issues/ISS-7711)\n<!-- closedloop-comment:${statusIds.organization}:${statusIds.user} -->`;
    await service.import(
      statusIds.organization,
      statusIds.artifact,
      { ...source, body },
      { historical: false }
    );
    expect(state.writes.some((write) => write.kind === "create")).toBe(false);
    expect(
      state.writes.find((write) => write.kind === "native")?.args
    ).toMatchObject({
      where: {
        id: statusIds.user,
        thread: {
          organizationId: statusIds.organization,
          artifactId: statusIds.artifact,
        },
      },
      data: { plainText: "Remote edit" },
    });
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("keeps a concurrent native edit and its remote conflict instead of overwriting it", async () => {
    state.existing = mapping();
    state.conflict = true;
    await service.import(statusIds.organization, statusIds.artifact, source, {
      historical: false,
    });
    expect(state.writes).toEqual([]);
    expect(state.signal).not.toHaveBeenCalled();
  });
  it("tombstones a source deletion with a native revision and thread signal", async () => {
    state.existing = mapping();
    await service.import(statusIds.organization, statusIds.artifact, source, {
      historical: false,
      deleted: true,
    });
    expect(
      state.writes.find((write) => write.kind === "native")?.args
    ).toMatchObject({
      data: { deletedAt: expect.any(Date), revision: { increment: 1 } },
    });
    expect(state.signal).toHaveBeenCalledOnce();
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("rejects a provider comment already attached to a different source issue before mutating native data", async () => {
    state.existing = { ...mapping(), issueMirrorId: "different-issue" };
    await expect(
      service.import(statusIds.organization, statusIds.artifact, source, {
        historical: false,
      })
    ).rejects.toThrow("different source issue");
    expect(state.writes).toEqual([]);
  });
  it("cannot project into a foreign organization's artifact", async () => {
    await service.import(
      statusIds.foreignOrganization,
      statusIds.artifact,
      source,
      { historical: false }
    );
    expect(state.writes).toEqual([]);
    expect(state.adopt).not.toHaveBeenCalled();
  });
});

describe("same-second source comment updates", () => {
  it("applies distinct text at an equal GitHub timestamp while keeping the original native author", async () => {
    state.existing = { ...mapping(), observedAt: new Date(source.updated_at) };
    await service.import(statusIds.organization, statusIds.artifact, source, {
      historical: false,
    });
    expect(
      state.writes.find((write) => write.kind === "native")?.args
    ).toMatchObject({
      data: { plainText: source.body, revision: { increment: 1 } },
    });
    expect(state.signal).toHaveBeenCalledOnce();
    expect(state.author).not.toHaveBeenCalled();
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("does not create revisions or thread signals for a same-body replay imported from GitHub", async () => {
    state.existing = {
      ...mapping(),
      observedAt: new Date(source.updated_at),
      source: {
        ...source,
        publishedBody: source.body,
        actorId: "original-author",
      },
    };
    await service.import(statusIds.organization, statusIds.artifact, source, {
      historical: true,
    });
    expect(state.writes).toEqual([]);
    expect(state.signal).not.toHaveBeenCalled();
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("still ignores a strictly older observation even when its body differs", async () => {
    state.existing = {
      ...mapping(),
      observedAt: new Date("2026-12-04T00:00:01Z"),
    };
    await service.import(statusIds.organization, statusIds.artifact, source, {
      historical: false,
    });
    expect(state.writes).toEqual([]);
    expect(state.signal).not.toHaveBeenCalled();
  });
  it("adopts using only the signed creation identity after the current GitHub body removed the marker", async () => {
    state.adopted = mapping();
    const signed = {
      ...source,
      body: `Original published text\n<!-- closedloop-comment:${statusIds.organization}:${statusIds.user} -->`,
    };
    const current = {
      ...source,
      body: "Current GitHub edit without the marker",
    };
    await service.import(statusIds.organization, statusIds.artifact, current, {
      historical: false,
      publicationIdentitySource: signed,
    });
    expect(state.adopt).toHaveBeenCalledWith(
      expect.anything(),
      statusIds.organization,
      statusIds.mirror,
      expect.objectContaining({
        id: source.id,
        body: signed.body,
        user: source.user,
      })
    );
    expect(
      state.writes.find((write) => write.kind === "native")?.args
    ).toMatchObject({ data: { plainText: current.body } });
    expect(state.writes.some((write) => write.kind === "create")).toBe(false);
    expect(
      state.writes.find((write) => write.kind === "mapping")?.args
    ).toMatchObject({
      update: {
        source: {
          publishedBody: current.body,
          actorId: "original-author",
          githubUserId: "42",
        },
      },
    });
    expect(state.notify).not.toHaveBeenCalled();
  });
  it("rejects a signed identity hint for another provider comment or a different known GitHub author", () => {
    for (const signed of [
      { ...source, id: source.id + 1 },
      { ...source, user: { id: 99, login: "other" } },
    ]) {
      expect(() =>
        service.import(statusIds.organization, statusIds.artifact, source, {
          historical: false,
          publicationIdentitySource: signed,
        })
      ).toThrow("does not match the live comment");
    }
    expect(state.adopt).not.toHaveBeenCalled();
    expect(state.writes).toEqual([]);
  });
});
