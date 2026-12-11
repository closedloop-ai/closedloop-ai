import { Result } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  createPullRequest,
  createPullRequestReviewCommentCreatedEvent,
  createReviewComment,
} from "@/__tests__/fixtures/github-webhook-fixtures";
import {
  type CommentTestOrg,
  commentTraceAnchor,
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import {
  applyInput,
  at,
  issueCommentEvent,
  seedGitHubCommentScope,
} from "@/__tests__/support/comments/github-apply-external.test-fixtures";
import {
  makeIssueComment,
  makeIssueCommentEvent,
} from "@/__tests__/support/comments/github-issue-webhook.test-fixtures";
import { seedCopiedCommentNotification } from "@/__tests__/support/notifications/deletion.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { commentsService } from "@/app/comments/service";
import { handleIssueComment } from "@/app/webhooks/github/handlers/issue-comment-handler";
import { handlePullRequestReviewComment } from "@/app/webhooks/github/handlers/pull-request-review-comment-handler";
import { createCommentLiveState } from "./comment-capabilities";
import { presentCommentThreadDto } from "./comment-read";
import { applyExternal } from "./github/apply-external";

const mocks = vi.hoisted(() => ({
  tasks: [] as Promise<unknown>[],
  commentWritten: vi.fn(),
  recordCommentCreated: vi.fn(),
  logError: vi.fn(),
  owner: vi.fn(),
  context: vi.fn(),
  activity: vi.fn(),
}));
vi.mock("@vercel/functions", () => ({
  waitUntil: (task: Promise<unknown>) => {
    mocks.tasks.push(task);
  },
}));
vi.mock("@/app/notifications/service", () => ({
  notificationService: {
    commentWritten: mocks.commentWritten,
    commentWrittenBatch: async (
      organizationId: string,
      changes: { commentId: string }[]
    ) => {
      for (const change of changes) {
        await mocks.commentWritten({ ...change, organizationId });
      }
      return Result.ok(undefined);
    },
    recordCommentCreated: mocks.recordCommentCreated,
  },
}));
vi.mock("./trace-comment-search-index", () => ({
  indexTraceCommentAfterCommit: vi.fn(),
  removeTraceCommentAfterCommit: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/app/webhooks/github/comment-owner-resolver", () => ({
  resolveGitHubCommentOwner: mocks.owner,
}));
vi.mock(
  "@/app/webhooks/github/handlers/pr-comment-context",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    loadPrContextForCommentWebhook: mocks.context,
  })
);
vi.mock(
  "@/app/webhooks/github/handlers/branch-activity-producer",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    persistGitHubBranchActivity: mocks.activity,
  })
);
const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;
const tracker = createCommittedTestOrganizationTracker();

describeIfDb("ISS-13954 comment notification producer wiring", () => {
  let org: CommentTestOrg;
  let webhookCommentId = 20_000;
  beforeAll(async () => {
    org = await seedCommentTestOrg(tracker);
  });
  beforeEach(async () => {
    await drain();
    mocks.recordCommentCreated.mockReset();
    mocks.recordCommentCreated.mockResolvedValue(Result.ok(undefined));
    mocks.commentWritten.mockReset();
    mocks.commentWritten.mockResolvedValue(Result.ok(undefined));
  });
  afterAll(async () => {
    await drain();
    await tracker.cleanup();
  });

  function createThread(clientId: string) {
    return commentsService.createThread({
      viewer: org.author,
      target: org.session,
      anchor: commentTraceAnchor(1),
      body: "root",
      mentions: [org.other.userId],
      clientId,
      present: presentCommentThreadDto({
        viewer: org.author,
        target: org.session,
        liveState: createCommentLiveState(org.author),
      }),
    });
  }

  it("schedules committed creates, replies and mention edits, never replayed writes", async () => {
    const transactionStates: boolean[] = [];
    mocks.commentWritten.mockImplementation(() => {
      transactionStates.push(withDb.inTransaction());
      return Promise.resolve(Result.ok(undefined));
    });
    mocks.recordCommentCreated.mockImplementation(() => {
      transactionStates.push(withDb.inTransaction());
      return Promise.resolve(Result.ok(undefined));
    });
    const first = await createThread("notification-root");
    expect(first.ok).toBe(true);
    if (!first.ok) {
      throw new Error("create failed");
    }
    const rootId = first.value.comments[0]?.id;
    expect(rootId).toBeDefined();
    await drain();
    expect(mocks.recordCommentCreated).toHaveBeenLastCalledWith({
      organizationId: org.organizationId,
      commentId: rootId,
      actorId: org.author.userId,
      artifactId: org.session.artifactId,
      threadId: first.value.id,
      isRoot: true,
    });
    await createThread("notification-root");
    await drain();
    expect(mocks.recordCommentCreated).toHaveBeenCalledTimes(1);
    const reply = await commentsService.reply({
      viewer: org.other,
      target: org.session,
      thread: { threadId: first.value.id },
      body: "reply",
      clientId: "notification-reply",
      present: presentCommentThreadDto({
        viewer: org.other,
        target: org.session,
        liveState: createCommentLiveState(org.other),
      }),
    });
    expect(reply.ok).toBe(true);
    await drain();
    expect(mocks.recordCommentCreated).toHaveBeenCalledTimes(2);
    expect(mocks.recordCommentCreated).toHaveBeenLastCalledWith(
      expect.objectContaining({
        actorId: org.other.userId,
        artifactId: org.session.artifactId,
        threadId: first.value.id,
        isRoot: false,
      })
    );
    if (!rootId) {
      throw new Error("missing root");
    }
    const edited = await commentsService.editComment({
      viewer: org.author,
      target: org.session,
      commentId: rootId,
      body: "edited",
      mentions: [org.staff.userId],
      present: presentCommentThreadDto({
        viewer: org.author,
        target: org.session,
        liveState: createCommentLiveState(org.author),
      }),
    });
    expect(edited.ok).toBe(true);
    await drain();
    expect(mocks.commentWritten).toHaveBeenLastCalledWith(
      expect.objectContaining({
        commentId: rootId,
        mentionedUserIds: [org.staff.userId],
        previousMentionedUserIds: [org.other.userId],
        isEdit: true,
      })
    );
    expect(transactionStates).toEqual([false, false, false]);
  });

  it("a notification failure cannot fail a committed comment", async () => {
    mocks.recordCommentCreated.mockRejectedValue(
      new Error("notification unavailable")
    );
    const result = await createThread("notification-failure");
    await drain();
    expect(mocks.logError).toHaveBeenCalledWith(
      "notification_write_failed",
      expect.objectContaining({ organizationId: org.organizationId })
    );
    expect(result.ok).toBe(true);
    await expect(drain()).resolves.toBeUndefined();
    expect(mocks.recordCommentCreated).toHaveBeenCalledOnce();
  });

  it("updates existing snippet on a native body-only edit without reviving notification state", async () => {
    const created = await createThread("snippet-edit");
    if (!(created.ok && created.value.comments[0])) {
      throw new Error("fixture missing");
    }
    await drain();
    const commentId = created.value.comments[0].id;
    const notification = await seedCopiedCommentNotification({
      organizationId: org.organizationId,
      recipientId: org.other.userId,
      commentId,
      threadId: created.value.id,
    });
    const before = await withDb((db) =>
      db.notification.update({
        where: { id: notification.id },
        data: { readAt: new Date(), archivedAt: new Date() },
      })
    );
    const edited = await commentsService.editComment({
      viewer: org.author,
      target: org.session,
      commentId,
      body: "redacted replacement",
      present: presentCommentThreadDto({
        viewer: org.author,
        target: org.session,
        liveState: createCommentLiveState(org.author),
      }),
    });
    expect(edited.ok).toBe(true);
    const after = await withDb((db) =>
      db.notification.findUnique({ where: { id: notification.id } })
    );
    expect(after).toEqual({
      ...before,
      payload: { retained: true, snippet: "redacted replacement" },
    });
    await withDb((db) =>
      db.notification.delete({
        where: { id: notification.id },
        select: { id: true },
      })
    );
  });

  it("schedules newly imported GitHub comments after commit, not replay or edits", async () => {
    const scope = await seedGitHubCommentScope(org.organizationId);
    const transactionStates: boolean[] = [];
    mocks.commentWritten.mockImplementation(() => {
      transactionStates.push(withDb.inTransaction());
      return Promise.resolve(Result.ok(undefined));
    });
    const event = issueCommentEvent(13_954);
    await applyExternal(applyInput(scope, [event]));
    await drain();
    expect(mocks.commentWritten).toHaveBeenCalledOnce();
    expect(mocks.commentWritten).toHaveBeenCalledWith({
      organizationId: org.organizationId,
      commentId: expect.any(String),
    });
    await applyExternal(applyInput(scope, [event]));
    await applyExternal(
      applyInput(scope, [
        issueCommentEvent(13_954, {
          providerUpdatedAt: at(10),
          bodyMarkdown: "edited",
        }),
      ])
    );
    await drain();
    expect(mocks.commentWritten).toHaveBeenCalledOnce();
    expect(transactionStates).toEqual([false]);
  });
  describe.each([
    {
      name: "issue comment",
      deliver: () =>
        handleIssueComment(
          makeIssueCommentEvent({
            comment: makeIssueComment({ id: webhookCommentId }),
          })
        ),
    },
    {
      name: "review comment",
      deliver: () =>
        handlePullRequestReviewComment(
          createPullRequestReviewCommentCreatedEvent(
            createReviewComment({ id: webhookCommentId, body: "review" }),
            createPullRequest({})
          )
        ),
    },
  ])("$name outer transaction", ({ deliver }) => {
    let activityStates: { inTransaction: boolean; taskCount: number }[];
    let notificationStates: { inTransaction: boolean; persisted: boolean }[];
    beforeEach(async () => {
      webhookCommentId += 1;
      mocks.activity.mockReset();
      org = await seedCommentTestOrg(tracker);
      const scope = await seedGitHubCommentScope(org.organizationId);
      activityStates = [];
      notificationStates = [];
      mocks.logError.mockClear();
      mocks.owner.mockResolvedValue({
        ok: true,
        organizationId: org.organizationId,
      });
      mocks.context.mockResolvedValue({
        id: scope.pullRequestDetailId,
        branchArtifactId: scope.branchArtifactId,
        isCurrentPullRequest: true,
        documentId: null,
        document: null,
      });
      mocks.activity.mockImplementation(() => {
        activityStates.push({
          inTransaction: withDb.inTransaction(),
          taskCount: mocks.tasks.length,
        });
        return Promise.resolve();
      });
      mocks.commentWritten.mockImplementation(async ({ commentId }) => {
        const inTransaction = withDb.inTransaction();
        const persisted = await withDb((db) =>
          db.comment.findUnique({ where: { id: commentId } })
        );
        notificationStates.push({
          inTransaction,
          persisted: persisted !== null,
        });
        return Result.ok(undefined);
      });
    });

    it("schedules only after the handler commits and replay stays silent", async () => {
      await deliver();
      await drain();
      expect(mocks.commentWritten).toHaveBeenCalledOnce();
      expect(notificationStates).toEqual([
        { inTransaction: false, persisted: true },
      ]);
      expect(activityStates).toEqual([{ inTransaction: true, taskCount: 0 }]);
      expect(mocks.logError).not.toHaveBeenCalled();
      await deliver();
      await drain();
      expect(mocks.commentWritten).toHaveBeenCalledOnce();
    });

    it("discards effects when activity persistence rolls back the comment", async () => {
      mocks.activity.mockRejectedValue(new Error("activity rollback"));
      await expect(deliver()).rejects.toThrow("activity rollback");
      await drain();
      expect(mocks.commentWritten).not.toHaveBeenCalled();
      expect(mocks.tasks).toHaveLength(0);
    });

    it("discards the failed attempt queue before retrying", async () => {
      mocks.activity.mockRejectedValueOnce(
        Object.assign(new Error("conflict"), { code: "P2034" })
      );
      await deliver();
      await drain();
      expect(mocks.activity).toHaveBeenCalledTimes(2);
      expect(notificationStates).toEqual([
        { inTransaction: false, persisted: true },
      ]);
      expect(mocks.logError).not.toHaveBeenCalled();
      expect(mocks.commentWritten).toHaveBeenCalledOnce();
    });
  });
});

async function drain(): Promise<void> {
  await Promise.all(mocks.tasks.splice(0));
}
