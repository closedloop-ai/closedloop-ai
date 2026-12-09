import { GitHubCommentThreadKind, Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  commentTraceAnchor,
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import {
  applyInput,
  at,
  issueCommentEvent,
  seedGitHubCommentScope,
  storedComment,
} from "@/__tests__/support/comments/github-apply-external.test-fixtures";
import { seedCopiedCommentNotification } from "@/__tests__/support/notifications/deletion.test-fixtures";
import { createNotificationFixture } from "@/__tests__/support/notifications/service-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { commentsService } from "@/app/comments/service";
import { applyExternal } from "@/app/comments/service/github/apply-external";
import { GitHubExternalEventKind } from "@/app/comments/service/github/apply-external-events";
import { notificationService } from "./service";

vi.mock("@/lib/notification-write-effects", () => ({
  scheduleNotificationWrite: vi.fn(),
}));
vi.mock("./service/written", () => ({
  notificationsWritten: vi.fn(async () => undefined),
}));
const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;
suite("deleted comment notification text", () => {
  afterAll(async () => {
    await withDb((db) =>
      db.notification.deleteMany({ where: { organizationId: { in: orgs } } })
    );
    await tracker.cleanup();
  });
  it("waits for an in-flight deletion before reading comment text", async () => {
    const org = await seedCommentTestOrg(tracker);
    orgs.push(org.organizationId);
    const created = await commentsService.createThread({
      viewer: org.author,
      target: org.session,
      anchor: commentTraceAnchor(1),
      body: "deleted confidential text",
      clientId: null,
      present: (_db, { threadId }) => Promise.resolve({ threadId }),
    });
    if (!created.ok) {
      throw new Error(`fixture thread not created: ${created.error}`);
    }
    const { threadId } = created.value;
    const root = await withDb((db) =>
      db.comment.findFirstOrThrow({ where: { threadId }, select: { id: true } })
    );
    const row = await seedCopiedCommentNotification({
      organizationId: org.organizationId,
      recipientId: org.other.userId,
      commentId: root.id,
      threadId,
    });
    let deletedReady: () => void = () => undefined;
    let releaseDelete: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      deletedReady = resolve;
    });
    const release = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });
    const deleting = commentsService.deleteComment(
      { viewer: org.author, target: org.session, commentId: root.id },
      async () => {
        deletedReady();
        await release;
      }
    );
    await Promise.race([
      ready,
      deleting.then((result) => {
        throw new Error(
          `delete settled before holding its lock: ${JSON.stringify(result)}`
        );
      }),
    ]);
    const writing = notificationService.commentWritten({
      organizationId: org.organizationId,
      commentId: root.id,
      mentionedUserIds: [org.other.userId],
    });
    try {
      await vi.waitFor(
        async () => {
          const waiting = await withDb((db) =>
            db.$queryRaw<
              { count: bigint }[]
            >(Prisma.sql`SELECT count(*) FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'
                AND query LIKE '%FOR UPDATE OF c%'`)
          );
          expect(Number(waiting[0]?.count)).toBeGreaterThan(0);
        },
        { timeout: 4000 }
      );
    } finally {
      releaseDelete();
      expect((await deleting).ok).toBe(true);
      await writing;
    }
    expect(
      (
        await withDb((db) =>
          db.notification.findUnique({ where: { id: row.id } })
        )
      )?.payload
    ).toEqual({ retained: true });
  });

  it("refreshes GitHub body edits even when no new mention notification is scheduled", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    const scope = await seedGitHubCommentScope(f.organizationId);
    await applyExternal(applyInput(scope, [issueCommentEvent(984_006)]));
    const stored = await storedComment(scope, 984_006);
    if (!stored) {
      throw new Error("fixture missing");
    }
    const row = await seedCopiedCommentNotification({
      organizationId: f.organizationId,
      recipientId: f.recipientId,
      commentId: stored.commentId,
      threadId: stored.threadId,
    });
    await applyExternal(
      applyInput(scope, [
        issueCommentEvent(984_006, {
          bodyMarkdown: "redacted GitHub text",
          providerUpdatedAt: at(10),
        }),
      ])
    );
    expect(
      await withDb((db) =>
        db.notification.findUnique({ where: { id: row.id } })
      )
    ).toEqual({
      ...row,
      payload: { retained: true, snippet: "redacted GitHub text" },
    });
    await applyExternal(
      applyInput(scope, [
        issueCommentEvent(984_006, {
          bodyMarkdown: "stale secret",
          providerUpdatedAt: at(5),
        }),
      ])
    );
    expect(
      (
        await withDb((db) =>
          db.notification.findUnique({ where: { id: row.id } })
        )
      )?.payload
    ).toEqual({ retained: true, snippet: "redacted GitHub text" });
  });

  it("scrubs GitHub delete delivery in the projection transaction", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    const scope = await seedGitHubCommentScope(f.organizationId);
    const event = issueCommentEvent(984_005);
    await applyExternal(applyInput(scope, [event]));
    const stored = await storedComment(scope, 984_005);
    if (!stored) {
      throw new Error("fixture missing");
    }
    const row = await seedCopiedCommentNotification({
      organizationId: f.organizationId,
      recipientId: f.recipientId,
      commentId: stored.commentId,
      threadId: stored.threadId,
    });
    await applyExternal(
      applyInput(scope, [
        {
          kind: GitHubExternalEventKind.CommentDelete,
          githubCommentId: 984_005,
          threadKind: GitHubCommentThreadKind.ISSUE_COMMENT,
          providerUpdatedAt: at(10),
        },
      ])
    );
    expect(
      (
        await withDb((db) =>
          db.notification.findUnique({ where: { id: row.id } })
        )
      )?.payload
    ).toEqual({ retained: true });
  });
});
