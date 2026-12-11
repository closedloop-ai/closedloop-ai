import { randomUUID } from "node:crypto";
import {
  ArtifactSubscriptionLevel,
  ArtifactSubscriptionOrigin,
} from "@repo/api/src/types/notification";
import { NotificationStateField } from "@repo/api/src/types/notification-api";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import {
  parseSignalEnvelope,
  REALTIME_SIGNAL_CHANNEL,
  type SignalEnvelope,
} from "@repo/realtime-contract/signal";
import {
  InboxChangeKind,
  inboxSignalDataSchema,
} from "@repo/realtime-contract/signals";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createNotificationFixture } from "@/__tests__/support/notifications/service-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  resolveThreadByExternalId,
  unresolveThreadByExternalId,
} from "@/app/comments/service/thread-resolution";
import { emitInboxChanged } from "./inbox-signal";
import { notificationService } from "./service";
import { notificationStateService } from "./state-service";

const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;

suite("notification commit-coupled realtime", () => {
  let listener: Client;
  const received: SignalEnvelope[] = [];
  beforeAll(async () => {
    listener = new Client({ connectionString: keys().DATABASE_URL });
    await listener.connect();
    listener.on("notification", (message) => {
      const parsed = parseSignalEnvelope(message.payload ?? "");
      if (parsed.success) {
        received.push(parsed.envelope);
      }
    });
    await listener.query(`LISTEN ${REALTIME_SIGNAL_CHANNEL}`);
  });
  afterAll(async () => {
    await listener?.end();
    await withDb.tx(async (tx) => {
      const where = { organizationId: { in: orgs } };
      await tx.notification.deleteMany({ where });
      await tx.artifactSubscription.deleteMany({ where });
      await tx.threadSubscription.deleteMany({ where });
    });
    await tracker.cleanup();
  });

  it("emits created, revived and state exactly once, with nothing for a rollback, no-op or disabled write", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await withDb((db) =>
      db.artifactSubscription.create({
        data: {
          organizationId: f.organizationId,
          userId: f.recipientId,
          artifactId: f.artifactId,
          level: ArtifactSubscriptionLevel.Subscribed,
          origin: ArtifactSubscriptionOrigin.Manual,
        },
      })
    );
    const input = {
      organizationId: f.organizationId,
      artifactId: f.artifactId,
      threadId: f.threadId,
      commentId: f.commentId,
      actorId: f.actorId,
      isRoot: true,
    };
    await notificationService.recordCommentCreated(input);
    expect(
      (await drain(f)).map((row) => inboxSignalDataSchema.parse(row.d).change)
    ).toEqual([InboxChangeKind.Created]);
    await notificationService.recordCommentCreated(input);
    expect(
      (await drain(f)).map((row) => inboxSignalDataSchema.parse(row.d).change)
    ).toEqual([InboxChangeKind.Revived]);
    const scope = { organizationId: f.organizationId, userId: f.recipientId };
    const mutation = {
      field: NotificationStateField.Read,
      value: true,
      target: { all: true as const, filters: {} },
    };
    const rollback = new Error("test rollback");
    await expect(
      withDb.tx(async () => {
        await notificationStateService.mutate(scope, mutation);
        throw rollback;
      })
    ).rejects.toBe(rollback);
    expect(await drain(f)).toEqual([]);
    expect(
      await withDb((db) =>
        db.notification.count({
          where: { organizationId: f.organizationId, readAt: { not: null } },
        })
      )
    ).toBe(0);
    await notificationStateService.mutate(scope, mutation);
    expect(
      (await drain(f)).map((row) => inboxSignalDataSchema.parse(row.d).change)
    ).toEqual([InboxChangeKind.State]);
    await notificationStateService.mutate(scope, mutation);
    expect(await drain(f)).toEqual([]);
  });

  it("fans a subscribed comment out once per recipient and excludes its actor", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    const recipients = [f.recipientId];
    for (let index = 0; index < 24; index += 1) {
      recipients.push((await createTestUser(f.organizationId)).id);
    }
    await withDb((db) =>
      db.artifactSubscription.createMany({
        data: [...recipients, f.actorId].map((userId) => ({
          organizationId: f.organizationId,
          userId,
          artifactId: f.artifactId,
          level: ArtifactSubscriptionLevel.Subscribed,
          origin: ArtifactSubscriptionOrigin.Owner,
        })),
      })
    );
    await notificationService.recordCommentCreated({
      organizationId: f.organizationId,
      artifactId: f.artifactId,
      threadId: f.threadId,
      commentId: f.commentId,
      actorId: f.actorId,
      isRoot: true,
    });
    const signals = await drain(f);
    expect(signals).toHaveLength(25);
    expect(new Set(signals.map((row) => row.c))).toEqual(
      new Set(
        recipients.map((id) =>
          formatChannelAddress(ChannelKind.Notifications, f.organizationId, [
            id,
          ])
        )
      )
    );
    expect(signals.some((row) => row.c.endsWith(`:${f.actorId}`))).toBe(false);
  });

  it("signals the thread's recipients when the thread is resolved or reopened", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await withDb((db) =>
      db.artifactSubscription.create({
        data: {
          organizationId: f.organizationId,
          userId: f.recipientId,
          artifactId: f.artifactId,
          level: ArtifactSubscriptionLevel.Subscribed,
          origin: ArtifactSubscriptionOrigin.Manual,
        },
      })
    );
    await notificationService.recordCommentCreated({
      organizationId: f.organizationId,
      artifactId: f.artifactId,
      threadId: f.threadId,
      commentId: f.commentId,
      actorId: f.actorId,
      isRoot: true,
    });
    await drain(f);
    const externalId = `ext-${randomUUID()}`;
    await withDb((db) =>
      db.commentThread.update({
        where: { id: f.threadId },
        data: { externalId },
        select: { id: true },
      })
    );
    const notification = await withDb((db) =>
      db.notification.findFirstOrThrow({
        where: { organizationId: f.organizationId, threadId: f.threadId },
        select: { id: true },
      })
    );
    const stateFor = async () =>
      (await drain(f)).map((row) => inboxSignalDataSchema.parse(row.d));

    await resolveThreadByExternalId(f.organizationId, externalId, new Date());
    expect(await stateFor()).toEqual([
      { notificationId: notification.id, change: InboxChangeKind.State },
    ]);
    await resolveThreadByExternalId(f.organizationId, externalId, new Date());
    expect(await stateFor()).toEqual([]);
    await unresolveThreadByExternalId(f.organizationId, externalId);
    expect(await stateFor()).toEqual([
      { notificationId: notification.id, change: InboxChangeKind.State },
    ]);
  });

  async function drain(f: {
    organizationId: string;
    recipientId: string;
  }): Promise<SignalEnvelope[]> {
    const notificationId = randomUUID();
    const marker = JSON.stringify({
      notificationId,
      change: InboxChangeKind.State,
    });
    const arrived = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        listener.off("notification", onNotification);
        reject(new Error("No notification sentinel received"));
      }, 5000);
      function onNotification(message: { payload?: string }) {
        const parsed = parseSignalEnvelope(message.payload ?? "");
        if (parsed.success && JSON.stringify(parsed.envelope.d) === marker) {
          clearTimeout(timeout);
          listener.off("notification", onNotification);
          resolve();
        }
      }
      listener.on("notification", onNotification);
    });
    await withDb.tx((tx) =>
      emitInboxChanged(tx, {
        ...f,
        notificationId,
        change: InboxChangeKind.State,
      })
    );
    await arrived;
    return received
      .splice(0)
      .filter(
        (row) =>
          row.c.startsWith(
            `${ChannelKind.Notifications}:${f.organizationId}:`
          ) && JSON.stringify(row.d) !== marker
      );
  }
});
