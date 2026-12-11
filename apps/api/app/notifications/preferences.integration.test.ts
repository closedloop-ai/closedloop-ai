import {
  ArtifactSubscriptionLevel,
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
import { notificationService } from "./service";
import { notificationsWritten } from "./service/written";

vi.mock("./service/written", () => ({ notificationsWritten: vi.fn() }));
const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;

suite("notification preference revival", () => {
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

  it("disabled conversation preferences prevent both create and revive; locked preferences do not", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await notificationService.setArtifactSubscription({
      ...f.scope,
      userId: f.recipientId,
      level: ArtifactSubscriptionLevel.Subscribed,
    });
    const preference = {
      organizationId: f.organizationId,
      userId: f.recipientId,
      type: NotificationType.SubscribedArtifactComment,
      enabled: false,
    };
    await notificationService.setPreference(preference);
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: f.commentId,
    });
    expect(await rows(f.organizationId)).toEqual([]);
    await notificationService.setPreference({ ...preference, enabled: true });
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: f.commentId,
    });
    await withDb((db) =>
      db.threadSubscription.create({
        data: {
          organizationId: f.organizationId,
          userId: f.recipientId,
          threadId: f.threadId,
        },
      })
    );
    await notificationService.setPreference({
      ...preference,
      type: NotificationType.ThreadReply,
      enabled: true,
    });
    const archivedAt = new Date("2026-01-01");
    await withDb((db) =>
      db.notification.updateMany({
        where: { organizationId: f.organizationId },
        data: { archivedAt },
      })
    );
    const before = (await rows(f.organizationId))[0];
    await notificationService.setPreference(preference);
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: (await addComment(f, f.actorId)).id,
    });
    expect((await rows(f.organizationId))[0]).toEqual(before);
    await notificationService.setPreference({
      ...preference,
      type: NotificationType.Mention,
    });
    await notificationService.commentWritten({
      organizationId: f.organizationId,
      commentId: (await addComment(f, f.actorId)).id,
      mentionedUserIds: [f.recipientId],
    });
    expect((await rows(f.organizationId))[0]?.archivedAt).toBeNull();
  });
});
