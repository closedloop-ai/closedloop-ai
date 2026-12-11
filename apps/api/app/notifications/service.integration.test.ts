import { MessageChannel } from "node:worker_threads";
import {
  ArtifactSubscriptionLevel,
  NotificationActorKind,
  NotificationChannel,
  NotificationType,
} from "@repo/api/src/types/notification";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addComment,
  createNotificationFixture,
  rows,
} from "@/__tests__/support/notifications/service-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { DB_FANOUT_MAX_CONCURRENCY } from "@/lib/db-fanout";
import { notificationService } from "./service";
import { runNotificationWriteBatch } from "./service/write";
import { notificationsWritten } from "./service/written";
import { notificationStateService } from "./state-service";

vi.mock("./service/written", () => ({ notificationsWritten: vi.fn() }));
const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;

suite("notification service database invariants", () => {
  beforeEach(() => {
    vi.mocked(notificationsWritten).mockResolvedValue(undefined);
  });
  afterAll(async () => {
    await withDb.tx(async (tx) => {
      const where = { organizationId: { in: orgs } };
      await tx.notification.deleteMany({ where });
      await tx.notificationDevice.deleteMany({ where });
      await tx.artifactSubscription.deleteMany({ where });
      await tx.threadSubscription.deleteMany({ where });
      await tx.notificationPreference.deleteMany({ where });
    });
    await tracker.cleanup();
  });

  it("bounds batch transactions", async () => {
    let active = 0;
    let peak = 0;
    const count = DB_FANOUT_MAX_CONCURRENCY * 3 + 1;
    await runNotificationWriteBatch(
      Array.from({ length: count }, () => async () => {
        active += 1;
        peak = Math.max(peak, active);
        expect(withDb.inTransaction()).toBe(true);
        await new Promise((resolve) => setTimeout(resolve, 0));
        active -= 1;
      })
    );
    expect(peak).toBeLessThanOrEqual(DB_FANOUT_MAX_CONCURRENCY);
    expect(active).toBe(0);
  });

  it("waits for sibling transactions before reporting a batch failure", async () => {
    let releaseSibling: () => void = () => {};
    let markStarted: () => void = () => {};
    const siblingStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const siblingRelease = new Promise<void>((resolve) => {
      releaseSibling = resolve;
    });
    let markRollbackCompleted: () => void = () => {};
    const rollbackCompleted = new Promise<void>((resolve) => {
      markRollbackCompleted = resolve;
    });
    const transact = withDb.tx;
    const observeTransaction: typeof withDb.tx = async (write, options) => {
      try {
        return await transact(write, options);
      } catch (error) {
        markRollbackCompleted();
        throw error;
      }
    };
    const transactionSpy = vi
      .spyOn(withDb, "tx")
      .mockImplementation(observeTransaction);
    let settled = false;
    const failure = new Error("notification batch member failed");
    const result = runNotificationWriteBatch([
      () => Promise.reject(failure),
      async () => {
        markStarted();
        await siblingRelease;
      },
    ]).then(
      () => {
        settled = true;
        return undefined;
      },
      (error: unknown) => {
        settled = true;
        return error;
      }
    );
    try {
      await siblingStarted;
      await rollbackCompleted;
      await afterPromiseReactions();
      expect(settled).toBe(false);
    } finally {
      releaseSibling();
      await result;
      transactionSpy.mockRestore();
    }
    expect(await result).toBe(failure);
    expect(settled).toBe(true);
  });

  it("creates one row under concurrent comments and revives without losing bookmarks or downgrading", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await notificationService.setArtifactSubscription({
      ...f.scope,
      userId: f.recipientId,
      level: ArtifactSubscriptionLevel.Subscribed,
    });
    await Promise.all(
      Array.from({ length: 5 }, () =>
        notificationService.commentWritten({
          organizationId: f.organizationId,
          commentId: f.commentId,
        })
      )
    );
    expect(await rows(f.organizationId)).toHaveLength(1);
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: f.commentId,
      mentionedUserIds: [f.recipientId],
    });
    const bookmark = new Date("2026-01-01T00:00:00Z");
    await withDb((db) =>
      db.notification.updateMany({
        where: { organizationId: f.organizationId },
        data: {
          readAt: bookmark,
          archivedAt: bookmark,
          bookmarkedAt: bookmark,
        },
      })
    );
    const reply = await addComment(f, f.actorId);
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: reply.id,
    });
    expect(await rows(f.organizationId)).toEqual([
      expect.objectContaining({
        type: NotificationType.Mention,
        commentId: reply.id,
        readAt: null,
        archivedAt: null,
        bookmarkedAt: bookmark,
      }),
    ]);
    expect((await rows(f.organizationId))[0]?.payload).toHaveProperty(
      "latestMentionedAt"
    );
  });

  it("rolls a created row back when the in-transaction extension throws", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    vi.mocked(notificationsWritten).mockRejectedValueOnce(
      new Error("extension failed")
    );
    await expect(
      notificationService.commentWritten({
        organizationId: f.organizationId,
        commentId: f.commentId,
        mentionedUserIds: [f.recipientId],
      })
    ).rejects.toThrow("extension failed");
    expect(await rows(f.organizationId)).toEqual([]);
  });

  it("opt-out survives later thread participation; mentions and subsequent mention revivals still arrive", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await notificationService.setArtifactSubscription({
      ...f.scope,
      userId: f.recipientId,
      level: ArtifactSubscriptionLevel.MentionsOnly,
    });
    const participated = await addComment(f, f.recipientId);
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: participated.id,
    });
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: f.commentId,
    });
    expect(await rows(f.organizationId)).toEqual([]);
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: f.commentId,
      mentionedUserIds: [f.recipientId],
    });
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: (await addComment(f, f.actorId)).id,
    });
    expect(await rows(f.organizationId)).toEqual([
      expect.objectContaining({ type: NotificationType.Mention }),
    ]);
  });

  it("deleting a notification takes its deliveries, and a later mention writes a fresh one", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    const mention = {
      organizationId: f.organizationId,
      commentId: f.commentId,
      mentionedUserIds: [f.recipientId],
    };
    await notificationService.commentWritten(mention);
    const [first] = await rows(f.organizationId);
    await withDb((db) =>
      db.notificationDelivery.create({
        data: {
          organizationId: f.organizationId,
          recipientId: f.recipientId,
          notificationId: first.id,
          channel: NotificationChannel.Email,
        },
      })
    );

    expect(
      await notificationStateService.remove(
        { organizationId: f.organizationId, userId: f.recipientId },
        first.id
      )
    ).toEqual({ ok: true, value: { changed: 1 } });
    expect(await rows(f.organizationId)).toEqual([]);
    expect(
      await withDb((db) =>
        db.notificationDelivery.count({
          where: { organizationId: f.organizationId },
        })
      )
    ).toBe(0);

    const reply = await addComment(f, f.actorId);
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: reply.id,
      mentionedUserIds: [f.recipientId],
    });
    const fresh = await rows(f.organizationId);
    expect(fresh).toHaveLength(1);
    expect(fresh[0].id).not.toBe(first.id);
  });

  it("records who an ownership change came from and whether the artifact was just created", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await notificationService.ownershipChanged({
      ...f.scope,
      previousAssigneeId: f.actorId,
      assigneeId: f.recipientId,
      actorId: f.actorId,
    });
    await notificationService.ownershipChanged({
      ...f.scope,
      previousAssigneeId: null,
      assigneeId: f.recipientId,
      actorId: f.actorId,
      isCreate: true,
    });
    expect(await rows(f.organizationId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: NotificationType.OwnershipChange,
          payload: { previousOwnerId: f.actorId },
        }),
        expect.objectContaining({
          type: NotificationType.OwnershipChange,
          payload: { created: true },
        }),
      ])
    );
  });

  it("owner bounce preserves manual opt-outs while explicit opt-in restores subscriptions", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    const event = {
      ...f.scope,
      previousAssigneeId: null,
      assigneeId: f.recipientId,
      actorId: f.actorId,
    };
    await notificationService.ownershipChanged(event);
    await notificationService.setArtifactSubscription({
      ...f.scope,
      userId: f.recipientId,
      level: ArtifactSubscriptionLevel.MentionsOnly,
    });
    await notificationService.ownershipChanged({
      ...event,
      previousAssigneeId: f.recipientId,
      assigneeId: f.actorId,
      actorId: f.recipientId,
    });
    await notificationService.ownershipChanged({
      ...event,
      previousAssigneeId: f.actorId,
    });
    expect(
      await withDb((db) =>
        db.artifactSubscription.findMany({
          where: { organizationId: f.organizationId },
        })
      )
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: f.actorId,
          level: ArtifactSubscriptionLevel.Subscribed,
        }),
        expect.objectContaining({
          userId: f.recipientId,
          level: ArtifactSubscriptionLevel.MentionsOnly,
        }),
      ])
    );
    await notificationService.setArtifactSubscription({
      ...f.scope,
      userId: f.recipientId,
      level: ArtifactSubscriptionLevel.MentionsOnly,
    });
    await notificationService.setArtifactSubscription({
      ...f.scope,
      userId: f.recipientId,
      level: ArtifactSubscriptionLevel.Subscribed,
    });
    expect(
      await withDb((db) =>
        db.artifactSubscription.count({
          where: {
            organizationId: f.organizationId,
            userId: f.recipientId,
            level: ArtifactSubscriptionLevel.Subscribed,
          },
        })
      )
    ).toBe(1);
  });

  it("self-create subscribes but does not notify; agent creation notifies the human owner", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    const event = {
      ...f.scope,
      previousAssigneeId: null,
      assigneeId: f.recipientId,
      actorId: f.recipientId,
      isCreate: true,
    };
    await notificationService.ownershipChanged(event);
    expect(await rows(f.organizationId)).toEqual([]);
    await notificationService.ownershipChanged({
      ...event,
      actorKind: NotificationActorKind.Agent,
    });
    await notificationService.ownershipChanged({
      ...event,
      isCreate: false,
      actorKind: NotificationActorKind.Agent,
    });
    expect(await rows(f.organizationId)).toEqual([
      expect.objectContaining({ type: NotificationType.OwnershipChange }),
    ]);
  });

  it("never sends comment, mention or reply notifications to the actor", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await notificationService.setArtifactSubscription({
      ...f.scope,
      userId: f.actorId,
      level: ArtifactSubscriptionLevel.Subscribed,
    });
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: f.commentId,
      mentionedUserIds: [f.actorId],
    });
    expect(await rows(f.organizationId)).toEqual([]);
  });

  it("rejects a foreign-org comment even when the supplied recipient belongs to the caller org", async () => {
    const a = await createNotificationFixture(tracker, orgs);
    const b = await createNotificationFixture(tracker, orgs);
    await notificationService.commentWritten({
      organizationId: a.organizationId,
      commentId: b.commentId,
      mentionedUserIds: [a.recipientId],
    });
    expect(await rows(a.organizationId)).toEqual([]);
    expect(await rows(b.organizationId)).toEqual([]);
  });

  it("backfill repeats without changing opt-outs or producing historical notifications", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await withDb((db) =>
      db.artifact.update({
        where: { id: f.artifactId, organizationId: f.organizationId },
        data: { assigneeId: f.recipientId },
      })
    );
    await notificationService.backfillOwnerSubscriptions(f.organizationId);
    await notificationService.backfillOwnerSubscriptions(f.organizationId);
    expect(
      await withDb((db) =>
        db.artifactSubscription.count({
          where: {
            organizationId: f.organizationId,
            level: ArtifactSubscriptionLevel.Subscribed,
          },
        })
      )
    ).toBe(1);
    await notificationService.setArtifactSubscription({
      ...f.scope,
      userId: f.recipientId,
      level: ArtifactSubscriptionLevel.MentionsOnly,
    });
    await notificationService.backfillOwnerSubscriptions(f.organizationId);
    expect(
      await withDb((db) =>
        db.artifactSubscription.count({
          where: {
            organizationId: f.organizationId,
            level: ArtifactSubscriptionLevel.MentionsOnly,
          },
        })
      )
    ).toBe(1);
    expect(await rows(f.organizationId)).toEqual([]);
  });

  it("late older mentions escalate without replacing the latest comment", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await notificationService.setArtifactSubscription({
      ...f.scope,
      userId: f.recipientId,
      level: ArtifactSubscriptionLevel.Subscribed,
    });
    const reply = await addComment(f, f.actorId, new Date("2030-01-01"));
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: reply.id,
    });
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: f.commentId,
      mentionedUserIds: [f.recipientId],
    });
    expect(await rows(f.organizationId)).toEqual([
      expect.objectContaining({
        type: NotificationType.Mention,
        commentId: reply.id,
      }),
    ]);
  });

  it("document mentions notify once per document and recipient, even after archive", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    const input = {
      ...f.scope,
      actorId: f.actorId,
      mentionedUserIds: [f.recipientId, f.recipientId],
    };
    await notificationService.documentMentions(input);
    const archivedAt = new Date("2026-01-01");
    await withDb((db) =>
      db.notification.updateMany({
        where: { organizationId: f.organizationId },
        data: { archivedAt },
      })
    );
    await notificationService.documentMentions(input);
    expect(await rows(f.organizationId)).toEqual([
      expect.objectContaining({
        threadId: `doc:${f.artifactId}:${f.recipientId}`,
        archivedAt,
      }),
    ]);
  });

  it("recordCommentCreated validates persisted scope and identity without mutating source membership", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await notificationService.setArtifactSubscription({
      ...f.scope,
      userId: f.recipientId,
      level: ArtifactSubscriptionLevel.Subscribed,
    });
    const input = {
      ...f.scope,
      commentId: f.commentId,
      threadId: f.threadId,
      actorId: f.actorId,
      isRoot: true,
    };
    await notificationService.recordCommentCreated({ ...input, isRoot: false });
    expect(await rows(f.organizationId)).toEqual([]);
    await notificationService.recordCommentCreated(input);
    expect(
      await withDb((db) =>
        db.threadSubscription.count({
          where: {
            organizationId: f.organizationId,
            userId: f.actorId,
            threadId: f.threadId,
          },
        })
      )
    ).toBe(0);
    const reply = await addComment(f, f.actorId);
    await notificationService.recordCommentCreated({
      ...input,
      commentId: reply.id,
      isRoot: false,
    });
    expect(await rows(f.organizationId)).toEqual([
      expect.objectContaining({
        commentId: reply.id,
        type: NotificationType.SubscribedArtifactComment,
      }),
    ]);
  });

  it("device-less outbox rows remain unique and contain only delivery state", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: f.commentId,
      mentionedUserIds: [f.recipientId],
    });
    const notification = (await rows(f.organizationId))[0];
    if (!notification) {
      throw new Error("missing notification");
    }
    const data = {
      organizationId: f.organizationId,
      recipientId: f.recipientId,
      notificationId: notification.id,
      channel: NotificationChannel.Email,
    };
    await withDb((db) => db.notificationDelivery.create({ data }));
    await expect(
      withDb((db) => db.notificationDelivery.create({ data }))
    ).rejects.toThrow();
    const row = await withDb((db) =>
      db.notificationDelivery.findFirst({
        where: { organizationId: f.organizationId },
      })
    );
    expect(row).not.toHaveProperty("payload");
    expect(row).not.toHaveProperty("snippet");
  });
});

function afterPromiseReactions(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.once("message", () => {
      port1.close();
      port2.close();
      resolve();
    });
    port2.postMessage(null);
  });
}
