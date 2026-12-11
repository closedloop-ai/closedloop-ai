import { ArtifactType } from "@repo/api/src/types/artifact";
import { ThreadSource } from "@repo/api/src/types/comment";
import {
  NotificationActorKind,
  NotificationCategory,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import type { NotificationRow } from "@repo/api/src/types/notification-api";
import {
  ExternalCommentProvider,
  GitHubCommentThreadKind,
  ThreadStatus,
  withDb,
} from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it } from "vitest";
import { seedGitHubCommentScope } from "@/__tests__/support/comments/github-apply-external.test-fixtures";
import {
  addComment,
  createNotificationFixture,
} from "@/__tests__/support/notifications/service-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { notificationReadService } from "./read-service";

const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;

const OPENED = new Date("2026-11-20T08:00:00Z");
const BEFORE_READ = new Date("2026-11-20T10:00:00Z");
const READ_THROUGH = new Date("2026-11-20T12:00:00Z");
const AFTER_READ = new Date("2026-11-20T14:00:00Z");
const RECIPIENT_GITHUB_ID = "4242";
const OTHER_GITHUB_ID = "9999";

suite("notification thread facts (ISS-14492)", () => {
  afterAll(async () => {
    await withDb.tx(async (tx) => {
      const where = { organizationId: { in: orgs } };
      await tx.notification.deleteMany({ where });
      await tx.gitHubCommentProjection.deleteMany({
        where: { comment: { thread: where } },
      });
      await tx.externalCommentAuthor.deleteMany({ where });
      await tx.gitHubUserConnection.deleteMany({ where });
    });
    await tracker.cleanup();
  });

  it("counts other people's replies and never the recipient's own", async () => {
    const f = await fixture();
    const other = await createTestUser(f.organizationId);
    await addComment(f, other.id);
    await addComment(f, f.recipientId);
    await addComment(f, other.id);
    const row = await insert(f);

    expect(await rowById(f, row.id)).toMatchObject({
      replyCount: 2,
      threadResolved: false,
    });
  });

  it("counts only the replies posted after the row was last read", async () => {
    const f = await fixture();
    const other = await createTestUser(f.organizationId);
    await withDb((db) =>
      db.comment.update({
        where: { id: f.commentId },
        data: { createdAt: OPENED },
      })
    );
    await addComment(f, other.id, BEFORE_READ);
    await addComment(f, other.id, AFTER_READ);
    await addComment(f, other.id, AFTER_READ);
    const read = await insert(f, { readThroughAt: READ_THROUGH });
    const neverRead = await insert(f, {
      recipientId: (await createTestUser(f.organizationId)).id,
    });

    expect(await rowById(f, read.id)).toMatchObject({ replyCount: 2 });
    expect(
      await rowById({ ...f, recipientId: neverRead.recipientId }, neverRead.id)
    ).toMatchObject({ replyCount: 3 });
  });

  it("does not count a GitHub reply from the recipient's linked account imported before the link", async () => {
    const f = await fixture();
    const thread = await gitHubThread(f);
    const shadow = await createTestUser(f.organizationId);
    await linkGitHub(f, RECIPIENT_GITHUB_ID);
    await addGitHubReply(f, thread, shadow.id, RECIPIENT_GITHUB_ID);
    await addGitHubReply(f, thread, shadow.id, OTHER_GITHUB_ID);
    const row = await insert(f, thread);

    expect(await rowById(f, row.id)).toMatchObject({ replyCount: 1 });
  });

  it("counts that GitHub reply again once the recipient's GitHub connection is revoked", async () => {
    const f = await fixture();
    const thread = await gitHubThread(f);
    const shadow = await createTestUser(f.organizationId);
    await linkGitHub(f, RECIPIENT_GITHUB_ID, new Date());
    await addGitHubReply(f, thread, shadow.id, RECIPIENT_GITHUB_ID);
    const row = await insert(f, thread);

    expect(await rowById(f, row.id)).toMatchObject({ replyCount: 1 });
  });

  it("reports a resolved thread and leaves its unread row out of the unread count", async () => {
    const f = await fixture();
    const openThreadId = await addThread(f);
    await insert(f);
    await insert(f, { threadId: openThreadId });
    await insert(f, {
      threadId: `doc:${f.artifactId}:${f.recipientId}`,
    });
    expect(await notificationReadService.unreadCount(f.scope)).toBe(3);

    await withDb((db) =>
      db.commentThread.update({
        where: { id: f.threadId },
        data: { status: ThreadStatus.RESOLVED, resolvedAt: new Date() },
      })
    );

    expect(await notificationReadService.unreadCount(f.scope)).toBe(2);
    const page = await notificationReadService.list(f.scope, { limit: 50 });
    if (!page.ok) {
      throw new Error("list failed");
    }
    const byThread = new Map(
      page.value.items.map((item) => [item.threadId, item])
    );
    expect(byThread.get(f.threadId)).toMatchObject({ threadResolved: true });
    expect(byThread.get(openThreadId)).toMatchObject({
      threadResolved: false,
    });
  });
});

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function fixture() {
  const f = await createNotificationFixture(tracker, orgs);
  return {
    ...f,
    scope: { organizationId: f.organizationId, userId: f.recipientId },
  };
}

function insert(
  f: Fixture,
  overrides: {
    artifactId?: string;
    readThroughAt?: Date;
    recipientId?: string;
    threadId?: string;
  } = {}
) {
  return withDb((db) =>
    db.notification.create({
      data: {
        organizationId: f.organizationId,
        recipientId: overrides.recipientId ?? f.recipientId,
        type: NotificationType.ThreadReply,
        category: NotificationCategory.Conversation,
        source: NotificationSource.Native,
        artifactId: overrides.artifactId ?? f.artifactId,
        artifactType: ArtifactType.Branch,
        threadId: overrides.threadId ?? f.threadId,
        actorId: f.actorId,
        actorKind: NotificationActorKind.User,
        payload: { snippet: "private" },
        ...(overrides.readThroughAt
          ? { readThroughAt: overrides.readThroughAt }
          : {}),
      },
    })
  );
}

async function rowById(
  f: { organizationId: string; recipientId: string },
  id: string
): Promise<NotificationRow | undefined> {
  const page = await notificationReadService.list(
    { organizationId: f.organizationId, userId: f.recipientId },
    { limit: 50 }
  );
  if (!page.ok) {
    throw new Error("list failed");
  }
  return page.value.items.find((item) => item.id === id);
}

function linkGitHub(f: Fixture, githubUserId: string, revokedAt?: Date) {
  return withDb((db) =>
    db.gitHubUserConnection.create({
      data: {
        organizationId: f.organizationId,
        userId: f.recipientId,
        githubUserId,
        login: "recipient-gh",
        normalizedLogin: "recipient-gh",
        ...(revokedAt ? { revokedAt } : {}),
      },
    })
  );
}

async function addGitHubReply(
  f: Fixture,
  thread: GitHubThread,
  shadowUserId: string,
  providerUserId: string
) {
  const comment = await addComment(thread, shadowUserId);
  await withDb(async (db) => {
    const author = await db.externalCommentAuthor.upsert({
      where: {
        organizationId_provider_providerUserId: {
          organizationId: f.organizationId,
          provider: ExternalCommentProvider.GITHUB,
          providerUserId,
        },
      },
      create: {
        organizationId: f.organizationId,
        provider: ExternalCommentProvider.GITHUB,
        providerUserId,
        providerLogin: `gh-${providerUserId}`,
        normalizedProviderLogin: `gh-${providerUserId}`,
        userId: shadowUserId,
      },
      update: {},
    });
    await db.gitHubCommentProjection.create({
      data: {
        commentId: comment.id,
        threadId: thread.threadId,
        externalAuthorId: author.id,
      },
      select: { commentId: true },
    });
  });
  return comment;
}

async function addThread(f: Fixture): Promise<string> {
  const thread = await withDb((db) =>
    db.commentThread.create({
      data: {
        organizationId: f.organizationId,
        artifactId: f.artifactId,
        source: ThreadSource.Native,
      },
    })
  );
  await addComment({ threadId: thread.id }, f.actorId);
  return thread.id;
}

type GitHubThread = { artifactId: string; threadId: string };

async function gitHubThread(f: Fixture): Promise<GitHubThread> {
  const scope = await seedGitHubCommentScope(f.organizationId);
  const threadId = await withDb.tx(async (db) => {
    const thread = await db.commentThread.create({
      data: {
        organizationId: f.organizationId,
        artifactId: scope.branchArtifactId,
        source: ThreadSource.Github,
      },
      select: { id: true },
    });
    await db.gitHubCommentThreadProjection.create({
      data: {
        threadId: thread.id,
        branchArtifactId: scope.branchArtifactId,
        pullRequestDetailId: scope.pullRequestDetailId,
        threadKind: GitHubCommentThreadKind.ISSUE_COMMENT,
      },
      select: { threadId: true },
    });
    return thread.id;
  });
  await addComment({ threadId }, f.actorId);
  return { artifactId: scope.branchArtifactId, threadId };
}
