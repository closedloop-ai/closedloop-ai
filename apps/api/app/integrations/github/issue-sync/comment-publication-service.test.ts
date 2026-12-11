vi.mock("./publication-target", () => ({
  verifyIssuePublicationTarget: async () => true,
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const db = {
    gitHubIssueSyncConfig: { findFirst: vi.fn() },
    user: { findFirst: vi.fn() },
    gitHubIssueMirror: { findFirst: vi.fn() },
    comment: { findFirst: vi.fn() },
    gitHubIssueCommentMirror: {
      findFirst: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
    },
    gitHubSyncRequest: { findFirst: vi.fn(), updateMany: vi.fn() },
  };
  return {
    db,
    row: {
      source: "NATIVE",
      subtype: "FEATURE",
      externalId: "native-client-id",
    },
    conflict: vi.fn(),
    credential: vi.fn(),
    octokit: vi.fn(),
    queue: {
      enqueue: vi.fn(),
      settle: vi.fn(),
      reschedule: vi.fn(),
      refreshBeforeWrite: vi.fn(),
    },
    issues: {
      listComments: vi.fn(),
      getComment: vi.fn(),
      createComment: vi.fn(),
      updateComment: vi.fn(),
      deleteComment: vi.fn(),
    },
  };
});
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  ArtifactSubtype: { ISSUE: "ISSUE", FEATURE: "FEATURE" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@repo/github/user-token-auth", () => ({
  getUserTokenOctokit: h.octokit,
}));
vi.mock("@/lib/github/github-user-credential", () => ({
  resolveGitHubUserCredential: h.credential,
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));
vi.mock("./work-kind", () => ({
  GitHubSyncWorkKind: { PublishComment: "publish_comment" },
}));

vi.mock("@repo/api/src/types/github-issue-sync", async (original) => ({
  ...(await original<object>()),
  GitHubIssueSyncState: {
    Pending: "pending",
    Current: "current",
    Failed: "failed",
    Unavailable: "unavailable",
  },
}));
vi.mock("@repo/api/src/types/comment-thread-dto", () => ({
  CommentDestination: { Private: "private", Github: "github" },
}));

import { ThreadSource } from "@repo/api/src/types/comment";
import { CommentDestination } from "@repo/api/src/types/comment-thread-dto";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { ArtifactSubtype } from "@repo/database";

vi.mock("@/app/comments/service/comment-command-pipeline", () => ({
  commitThreadChanges: vi.fn(),
}));

vi.mock("./comment-conflict-service", async (original) => ({
  ...(await original<object>()),
  githubIssueCommentConflictService: { record: h.conflict },
}));

import { publicationService } from "./comment-publication-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const org = "00000000-0000-4000-8000-000000000001";
const actor = "00000000-0000-4000-8000-000000000002";
const artifactId = "00000000-0000-4000-8000-000000000003";
const commentId = "00000000-0000-4000-8000-000000000004";
const input = {
  organizationId: org,
  actorId: actor,
  artifactId,
  commentId,
  body: "Comment",
  operation: "create" as const,
};
const remote = {
  id: 123,
  node_id: "node",
  html_url: "https://github.com/owner/repo/issues/1#issuecomment-123",
};

function claim(operation = "create") {
  return {
    id: "request",
    subjectKey: "repository",
    kind: "publish_comment",
    attempts: 1,
    nextAttemptAt: new Date(),
    claimedAt: new Date(),
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    organizationId: org,
    actorId: actor,
    operationKey: `comment:${commentId}:1:${operation}`,
    claimGeneration: 1,
    payload: { artifactId, commentId, body: "Comment", revision: 1, operation },
  } satisfies Parameters<typeof publicationService.execute>[0];
}

describe("issue comment publication", () => {
  beforeEach(() => {
    h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
    h.queue.refreshBeforeWrite.mockResolvedValue(true);
    h.db.gitHubIssueSyncConfig.findFirst.mockResolvedValue({ enabled: true });
    h.db.user.findFirst.mockResolvedValue({ id: actor });
    h.row.source = ThreadSource.Native;
    h.row.subtype = ArtifactSubtype.FEATURE;
    h.row.externalId = "native-client-id";
    h.db.gitHubIssueMirror.findFirst.mockImplementation(({ where }) => {
      const subtype = where.artifact.subtype;
      if (
        typeof subtype === "string"
          ? subtype !== h.row.subtype
          : !subtype.in.includes(h.row.subtype)
      ) {
        return null;
      }
      return {
        id: "mirror",
        repositoryId: "repository",
        number: 1,
        repository: { owner: "owner", name: "repo" },
        organization: { slug: "closedloop" },
        artifact: { slug: "ISS-15120" },
      };
    });
    h.db.comment.findFirst.mockImplementation(({ where }) => {
      if (
        (where.thread.organizationId && where.thread.organizationId !== org) ||
        (where.authorId && where.authorId !== actor)
      ) {
        return null;
      }
      if (
        where.externalId !== undefined &&
        where.externalId !== h.row.externalId
      ) {
        return null;
      }
      const source = where.thread.source;
      if (
        typeof source === "string"
          ? source !== h.row.source
          : !source.in.includes(h.row.source)
      ) {
        return null;
      }
      return { revision: 1, externalId: h.row.externalId };
    });
    h.db.gitHubIssueCommentMirror.findFirst.mockResolvedValue({
      id: "mapping",
      providerId: null,
      source: { actorId: actor, destination: CommentDestination.Github },
    });
    h.db.gitHubSyncRequest.findFirst.mockResolvedValue({ id: "request" });
    h.db.gitHubIssueCommentMirror.updateMany.mockResolvedValue({ count: 1 });
    h.credential.mockResolvedValue({
      ok: true,
      credential: {
        token: "author-token",
        scopes: ["repo"],
        githubUserId: "42",
        login: "author",
      },
    });
    h.octokit.mockReturnValue({ rest: { issues: h.issues } });
    h.issues.getComment.mockResolvedValue({
      data: { ...remote, user: { id: 42 } },
    });
    h.issues.listComments.mockResolvedValue({ data: [] });
    h.issues.createComment.mockResolvedValue({ data: remote });
    h.issues.updateComment.mockResolvedValue({ data: remote });
  });

  it("queues explicit publication in the ambient transaction with revision identity", async () => {
    await publicationService.enqueue(input);
    expect(h.queue.enqueue).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        actorId: actor,
        operationKey: `comment:${commentId}:1:create`,
      })
    );
  });
  it.each([ArtifactSubtype.FEATURE, ArtifactSubtype.ISSUE])(
    "accepts native ISS storage subtype %s with a client-id externalId",
    async (subtype) => {
      h.row.subtype = subtype;
      const result = await publicationService.enqueue(input);
      expect(result.ok).toBe(true);
      expect(h.queue.enqueue).toHaveBeenCalled();
    }
  );
  it.each(["update", "delete"] as const)(
    "allows the mapped inbound GitHub author to %s",
    async (operation) => {
      h.row.source = ThreadSource.Github;
      h.row.externalId = "github:issue-comment:123";
      h.db.gitHubIssueCommentMirror.findFirst.mockResolvedValue({
        id: "mapping",
        providerId: "123",
        source: {
          destination: CommentDestination.Github,
          actorId: actor,
          githubUserId: "42",
        },
      });
      expect(
        (await publicationService.enqueue({ ...input, operation })).ok
      ).toBe(true);
      await publicationService.execute(claim(operation));
      expect(h.queue.settle).toHaveBeenCalled();
    }
  );
  it("rejects inbound comments without their real issue mapping", async () => {
    h.row.source = ThreadSource.Github;
    h.db.gitHubIssueCommentMirror.findFirst.mockResolvedValue(null);
    expect(
      (await publicationService.enqueue({ ...input, operation: "update" })).ok
    ).toBe(false);
    await publicationService.execute(claim("update"));
    expect(h.issues.updateComment).not.toHaveBeenCalled();
  });
  it("does not create a second provider comment from an imported comment", async () => {
    h.row.source = ThreadSource.Github;
    expect((await publicationService.enqueue(input)).ok).toBe(false);
  });
  it("rejects an update when the current provider author differs", async () => {
    h.row.source = ThreadSource.Github;
    h.db.gitHubIssueCommentMirror.findFirst.mockResolvedValue({
      id: "mapping",
      providerId: "123",
      source: {
        destination: CommentDestination.Github,
        actorId: actor,
        githubUserId: "42",
      },
    });
    h.issues.getComment.mockResolvedValue({
      data: { ...remote, user: { id: 99 } },
    });
    await publicationService.execute(claim("update"));
    expect(h.issues.updateComment).not.toHaveBeenCalled();
    expect(h.db.gitHubIssueCommentMirror.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          state: GitHubIssueSyncState.Failed,
          source: expect.objectContaining({
            reason: GitHubSyncRequestReason.PublicationPermissionRequired,
          }),
        }),
      })
    );
  });
  it.each([
    { denial: "unavailable", state: GitHubIssueSyncState.Unavailable },
    { denial: "insufficient_scope", state: GitHubIssueSyncState.Failed },
  ])(
    "persists $denial instead of continuing to report current",
    async ({ denial, state }) => {
      h.credential.mockResolvedValue({ ok: false, denial });
      await publicationService.execute(claim());
      expect(h.db.gitHubIssueCommentMirror.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { id: "mapping", organizationId: org },
          data: expect.objectContaining({
            state,
            source: expect.objectContaining({
              reason: `publication_${denial}`,
            }),
          }),
        })
      );
    }
  );
  it.each([{ organizationId: "other" }, { actorId: "other" }])(
    "rejects scope or ownership mismatch %j",
    async (override) => {
      expect(
        (await publicationService.enqueue({ ...input, ...override })).ok
      ).toBe(false);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
    }
  );
  it("never publishes private comments without a per-comment opt-in", async () => {
    h.db.gitHubIssueCommentMirror.findFirst.mockResolvedValue({
      id: "mapping",
      source: {},
    });
    await publicationService.execute(claim());
    expect(h.credential).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.PublicationPermissionRequired,
      300
    );
  });
  it("uses original author user credential, marker and real app deep link", async () => {
    await publicationService.execute(claim());
    expect(h.credential).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: org, userId: actor })
    );
    expect(h.octokit).toHaveBeenCalledWith("author-token");
    expect(h.issues.createComment).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining(
          `/closedloop/documents/ISS-15120?comments=open&comment=${commentId}`
        ),
      })
    );
    expect(h.db.gitHubIssueCommentMirror.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          providerId: "123",
          state: GitHubIssueSyncState.Current,
        }),
      })
    );
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it.each(["update", "delete"])(
    "publishes %s against the existing real comment",
    async (operation) => {
      h.db.gitHubIssueCommentMirror.findFirst.mockResolvedValue({
        id: "mapping",
        providerId: "123",
        source: {
          actorId: actor,
          destination: CommentDestination.Github,
          githubUserId: "42",
        },
      });
      await publicationService.execute(claim(operation));
      const write =
        operation === "update"
          ? h.issues.updateComment
          : h.issues.deleteComment;
      expect(write).toHaveBeenCalledWith(
        expect.objectContaining({ comment_id: 123 })
      );
      expect(h.issues.createComment).not.toHaveBeenCalled();
    }
  );
  it.each(["not_connected", "insufficient_scope", "unavailable"])(
    "preserves credential denial %s",
    async (denial) => {
      h.credential.mockResolvedValue({ ok: false, denial });
      await publicationService.execute(claim());
      expect(h.queue.reschedule).toHaveBeenCalledWith(
        expect.anything(),
        `publication_${denial}`,
        300
      );
      expect(h.octokit).not.toHaveBeenCalled();
    }
  );
  it("reconciles timeout-after-create before retry and never posts twice", async () => {
    h.issues.createComment.mockRejectedValue(
      new Error("timeout after accepted")
    );
    await publicationService.execute(claim());
    const saved =
      h.db.gitHubIssueCommentMirror.updateMany.mock.calls[0][0].data.source;
    expect(saved.createAttempted).toBe(true);
    h.db.gitHubIssueCommentMirror.findFirst.mockResolvedValue({
      id: "mapping",
      providerId: null,
      source: saved,
    });
    h.issues.listComments.mockResolvedValue({
      data: [
        {
          ...remote,
          user: { id: 42 },
          body: `accepted <!-- closedloop-comment:${org}:${commentId} -->`,
        },
      ],
    });
    await publicationService.execute(claim());
    expect(h.issues.createComment).toHaveBeenCalledTimes(1);
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("retains an ambiguous create when source lookup has not found it yet", async () => {
    h.db.gitHubIssueCommentMirror.findFirst.mockResolvedValue({
      id: "mapping",
      providerId: null,
      source: {
        destination: CommentDestination.Github,
        actorId: actor,
        createAttempted: true,
      },
    });
    await publicationService.execute(claim());
    expect(h.issues.createComment).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.PublicationAmbiguousCreate,
      300
    );
  });
  it.each(["config", "actor", "issue"])(
    "rechecks current %s permission before publication",
    async (missing) => {
      if (missing === "config") {
        h.db.gitHubIssueSyncConfig.findFirst.mockResolvedValue(null);
      }
      if (missing === "actor") {
        h.db.user.findFirst.mockResolvedValue(null);
      }
      if (missing === "issue") {
        h.db.gitHubIssueMirror.findFirst.mockResolvedValue(null);
      }
      await publicationService.execute(claim());
      expect(h.credential).not.toHaveBeenCalled();
    }
  );
  it("does not post after losing the create reservation", async () => {
    h.db.gitHubIssueCommentMirror.updateMany.mockResolvedValue({ count: 0 });
    await publicationService.execute(claim());
    expect(h.issues.createComment).not.toHaveBeenCalled();
  });
  it("does not replay an already completed operation", async () => {
    h.db.gitHubIssueCommentMirror.findFirst.mockResolvedValue({
      id: "mapping",
      source: {
        destination: CommentDestination.Github,
        actorId: actor,
        operationKey: claim().operationKey,
      },
    });
    await publicationService.execute(claim());
    expect(h.credential).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("rejects a GitHub account change for an existing authored comment", async () => {
    h.db.gitHubIssueCommentMirror.findFirst.mockResolvedValue({
      id: "mapping",
      providerId: "123",
      source: {
        destination: CommentDestination.Github,
        actorId: actor,
        githubUserId: "original-account",
      },
    });
    await publicationService.execute(claim("update"));
    expect(h.octokit).not.toHaveBeenCalled();
  });
  it.each([
    { status: 401, reason: "credential_unauthorized" },
    { status: 403, reason: "credential_insufficient_scope" },
  ])("surfaces a provider write denial $status", async ({ status, reason }) => {
    h.issues.createComment.mockRejectedValue({ status });
    await publicationService.execute(claim());
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      reason,
      undefined
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("finds accepted comments beyond the first page and ignores another author's marker", async () => {
    const marker = `<!-- closedloop-comment:${org}:${commentId} -->`;
    h.issues.listComments
      .mockResolvedValueOnce({
        data: Array.from({ length: 100 }, () => ({
          ...remote,
          body: marker,
          user: { id: 99 },
        })),
      })
      .mockResolvedValueOnce({
        data: [{ ...remote, body: marker, user: { id: 42 } }],
      });
    await publicationService.execute(claim());
    expect(h.issues.listComments).toHaveBeenCalledTimes(2);
    expect(h.issues.createComment).not.toHaveBeenCalled();
  });
  it("settles a replayed delete already absent in GitHub", async () => {
    h.db.gitHubIssueCommentMirror.findFirst.mockResolvedValue({
      id: "mapping",
      providerId: "123",
      source: {
        destination: CommentDestination.Github,
        actorId: actor,
        githubUserId: "42",
      },
    });
    h.issues.deleteComment.mockRejectedValue({ status: 404 });
    await publicationService.execute(claim("delete"));
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("keeps both versions when the original author's remote comment and local edit diverge", async () => {
    h.db.gitHubIssueCommentMirror.findFirst.mockResolvedValue({
      id: "mapping",
      providerId: "123",
      source: {
        destination: CommentDestination.Github,
        actorId: actor,
        githubUserId: "42",
        publishedBody: "Original",
      },
    });
    h.issues.getComment.mockResolvedValue({
      data: { user: { id: 42 }, body: "Remote edit" },
    });
    await publicationService.execute(claim("update"));
    expect(h.issues.updateComment).not.toHaveBeenCalled();
    expect(h.conflict).toHaveBeenCalledWith(
      expect.anything(),
      commentId,
      artifactId,
      { body: "Comment", deleted: false },
      { body: "Remote edit", deleted: false }
    );
  });
});
