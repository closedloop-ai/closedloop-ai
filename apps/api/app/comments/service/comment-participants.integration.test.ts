import { randomUUID } from "node:crypto";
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
  type CommentTestOrg,
  commentTraceAnchor,
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { commentsService } from "@/app/comments/service";
import { notificationService } from "@/app/notifications/service";
import { notificationsWritten } from "@/app/notifications/service/written";
import { createCommentLiveState } from "./comment-capabilities";
import type * as participantModule from "./comment-participants";
import { presentCommentThreadDto } from "./comment-read";

const state = vi.hoisted(() => ({
  jobs: [] as (() => Promise<unknown>)[],
  failMembership: false,
}));
vi.mock("@/lib/notification-write-effects", () => ({
  scheduleNotificationWrite: (_org: string, write: () => Promise<unknown>) =>
    state.jobs.push(write),
}));
vi.mock("@/app/notifications/service/written", () => ({
  notificationsWritten: vi.fn(async () => undefined),
}));
vi.mock("./trace-comment-search-index", () => ({
  indexTraceCommentAfterCommit: vi.fn(),
  removeTraceCommentAfterCommit: vi.fn(),
}));
vi.mock("./comment-participants", async (importOriginal) => {
  const original = await importOriginal<typeof participantModule>();
  return {
    ...original,
    recordCommentParticipants: async (
      ...args: Parameters<typeof original.recordCommentParticipants>
    ) => {
      await original.recordCommentParticipants(...args);
      if (state.failMembership) {
        throw new Error("membership rejected");
      }
    },
  };
});
const tracker = createCommittedTestOrganizationTracker();
const suite = keys().DATABASE_URL ? describe : describe.skip;
suite("comment membership commits at the source", () => {
  let org: CommentTestOrg;
  beforeAll(async () => {
    org = await seedCommentTestOrg(tracker);
  });
  beforeEach(() => {
    state.jobs = [];
    state.failMembership = false;
    vi.mocked(notificationsWritten).mockResolvedValue(undefined);
  });
  afterAll(async () => {
    await withDb(async (db) => {
      await db.notification.deleteMany({
        where: { organizationId: org.organizationId },
      });
      await db.threadSubscription.deleteMany({
        where: { organizationId: org.organizationId },
      });
    });
    await tracker.cleanup();
  });
  function present(viewer = org.author) {
    return presentCommentThreadDto({
      viewer,
      target: org.session,
      liveState: createCommentLiveState(viewer),
    });
  }
  function create(clientId = randomUUID()) {
    return commentsService.createThread({
      viewer: org.author,
      target: org.session,
      anchor: commentTraceAnchor(1),
      body: "A",
      clientId,
      present: present(),
    });
  }
  it("notifies A about B's immediate reply while A's notification job has never run", async () => {
    const first = await create();
    if (!first.ok) {
      throw new Error("fixture failed");
    }
    expect(state.jobs).toHaveLength(1);
    expect(
      await withDb((db) =>
        db.threadSubscription.findMany({ where: { threadId: first.value.id } })
      )
    ).toMatchObject([{ userId: org.author.userId }]);
    const reply = await commentsService.reply({
      viewer: org.other,
      target: org.session,
      thread: { threadId: first.value.id },
      clientId: null,
      body: "B",
      present: present(org.other),
    });
    expect(reply.ok).toBe(true);
    await state.jobs[1]?.();
    expect(
      await withDb((db) =>
        db.notification.findMany({
          where: { threadId: first.value.id, recipientId: org.author.userId },
        })
      )
    ).toHaveLength(1);
  });
  it("keeps committed comments and membership after notification delivery fails", async () => {
    const first = await create();
    if (!first.ok) {
      throw new Error("fixture failed");
    }
    const reply = await commentsService.reply({
      viewer: org.other,
      target: org.session,
      thread: { threadId: first.value.id },
      clientId: null,
      body: "B",
      present: present(org.other),
    });
    expect(reply.ok).toBe(true);
    vi.mocked(notificationsWritten).mockRejectedValueOnce(
      new Error("notification failed")
    );
    await expect(state.jobs[1]?.()).rejects.toThrow("notification failed");
    expect(
      await withDb((db) =>
        db.comment.count({ where: { threadId: first.value.id } })
      )
    ).toBe(2);
    expect(
      (
        await withDb((db) =>
          db.threadSubscription.findMany({
            where: { threadId: first.value.id },
          })
        )
      )
        .map(({ userId }) => userId)
        .sort()
    ).toEqual([org.author.userId, org.other.userId].sort());
  });

  it("rolls back comment and membership together when membership persistence fails", async () => {
    const before = await withDb((db) =>
      db.threadSubscription.count({
        where: { organizationId: org.organizationId },
      })
    );
    state.failMembership = true;
    const clientId = randomUUID();
    await expect(create(clientId)).rejects.toThrow("membership rejected");
    expect(
      await withDb((db) =>
        db.commentThread.count({
          where: { organizationId: org.organizationId, externalId: clientId },
        })
      )
    ).toBe(0);
    expect(state.jobs).toHaveLength(0);
    expect(
      await withDb((db) =>
        db.threadSubscription.count({
          where: { organizationId: org.organizationId },
        })
      )
    ).toBe(before);
  });
  it("does not reenroll explicit unsubscribers on late fanout, create replay, or body-only edit", async () => {
    const clientId = randomUUID();
    const first = await create(clientId);
    if (!(first.ok && first.value.comments[0])) {
      throw new Error("fixture failed");
    }
    expect(
      await notificationService.removeThreadSubscription({
        organizationId: org.organizationId,
        userId: org.author.userId,
        threadId: first.value.id,
      })
    ).toEqual(Result.ok(undefined));
    await state.jobs[0]?.();
    await create(clientId);
    await commentsService.editComment({
      viewer: org.author,
      target: org.session,
      commentId: first.value.comments[0].id,
      body: "edited",
      present: present(),
    });
    for (const job of state.jobs) {
      await job();
    }
    expect(
      await withDb((db) =>
        db.threadSubscription.count({
          where: { threadId: first.value.id, userId: org.author.userId },
        })
      )
    ).toBe(0);
    await commentsService.editComment({
      viewer: org.author,
      target: org.session,
      commentId: first.value.comments[0].id,
      body: "mention",
      mentions: [org.other.userId],
      present: present(),
    });
    expect(
      await withDb((db) =>
        db.threadSubscription.findMany({ where: { threadId: first.value.id } })
      )
    ).toMatchObject([{ userId: org.other.userId }]);
  });
});
