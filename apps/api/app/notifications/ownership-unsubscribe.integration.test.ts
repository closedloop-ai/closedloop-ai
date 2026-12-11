import { randomUUID } from "node:crypto";
import { Result, Status } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  createNotificationFixture,
  rows,
} from "@/__tests__/support/notifications/service-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { notificationService } from "./service";

vi.mock("./service/written", () => ({ notificationsWritten: vi.fn() }));
const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;
suite("owner eligibility and thread unsubscribe", () => {
  afterAll(async () => {
    await withDb.tx(async (tx) => {
      const where = { organizationId: { in: orgs } };
      await tx.notification.deleteMany({ where });
      await tx.artifactSubscription.deleteMany({ where });
      await tx.threadSubscription.deleteMany({ where });
    });
    await tracker.cleanup();
  });
  it("does not subscribe or notify an inactive owner, then accepts the reactivated owner", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await withDb((db) =>
      db.user.update({ where: { id: f.recipientId }, data: { active: false } })
    );
    const event = {
      ...f.scope,
      actorId: f.actorId,
      assigneeId: f.recipientId,
      previousAssigneeId: null,
    };
    expect(await notificationService.ownershipChanged(event)).toEqual(
      Result.ok(undefined)
    );
    expect(await rows(f.organizationId)).toHaveLength(0);
    expect(
      await withDb((db) =>
        db.artifactSubscription.count({
          where: { organizationId: f.organizationId },
        })
      )
    ).toBe(0);
    await withDb((db) =>
      db.user.update({ where: { id: f.recipientId }, data: { active: true } })
    );
    await notificationService.ownershipChanged(event);
    expect(await rows(f.organizationId)).toHaveLength(1);
    expect(
      await withDb((db) =>
        db.artifactSubscription.count({
          where: { organizationId: f.organizationId },
        })
      )
    ).toBe(1);
  });
  it("rejects missing and foreign unsubscribe targets and preserves their subscriptions", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    const other = await createNotificationFixture(tracker, orgs);
    const input = {
      organizationId: f.organizationId,
      userId: f.recipientId,
      threadId: f.threadId,
    };
    await withDb((db) => db.threadSubscription.create({ data: input }));
    for (const userId of [randomUUID(), other.recipientId]) {
      expect(
        await notificationService.removeThreadSubscription({ ...input, userId })
      ).toEqual(Result.err(Status.NotFound));
    }
    for (const threadId of [randomUUID(), other.threadId]) {
      expect(
        await notificationService.removeThreadSubscription({
          ...input,
          threadId,
        })
      ).toEqual(Result.err(Status.NotFound));
    }
    expect(
      await withDb((db) => db.threadSubscription.count({ where: input }))
    ).toBe(1);
    expect(await notificationService.removeThreadSubscription(input)).toEqual(
      Result.ok(undefined)
    );
    expect(
      await withDb((db) => db.threadSubscription.count({ where: input }))
    ).toBe(0);
    expect(await notificationService.removeThreadSubscription(input)).toEqual(
      Result.ok(undefined)
    );
  });
});
