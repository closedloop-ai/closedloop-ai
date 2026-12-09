import { BranchStatus } from "@repo/api/src/types/branch";
import {
  ArtifactSubscriptionLevel,
  ArtifactSubscriptionOrigin,
  NotificationPreferenceScope,
  NotificationType,
} from "@repo/api/src/types/notification";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it } from "vitest";
import { observeStatements } from "@/__tests__/support/db-statement-observer";
import {
  createNotificationFixture,
  rows,
} from "@/__tests__/support/notifications/service-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { notificationService } from "./service";
import { OWNER_SUBSCRIPTION_BACKFILL_PAGE_SIZE } from "./service/backfill";

const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;

suite("notification bounded database work", () => {
  afterAll(async () => {
    await withDb.tx(async (tx) => {
      const where = { organizationId: { in: orgs } };
      await tx.notification.deleteMany({ where });
      await tx.artifactSubscription.deleteMany({ where });
      await tx.threadSubscription.deleteMany({ where });
      await tx.notificationPreference.deleteMany({ where });
    });
    await tracker.cleanup();
  });

  it("commits all owner pages separately and preserves opt-outs on repeat", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    const count = OWNER_SUBSCRIPTION_BACKFILL_PAGE_SIZE * 2 + 1;
    await withDb((db) =>
      db.artifact.createMany({
        data: Array.from({ length: count }, () => ({
          organizationId: f.organizationId,
          assigneeId: f.recipientId,
          type: ArtifactType.BRANCH,
          name: "backfill page",
          status: BranchStatus.Open,
        })),
      })
    );
    await notificationService.setArtifactSubscription({
      ...f.scope,
      userId: f.recipientId,
      level: ArtifactSubscriptionLevel.MentionsOnly,
    });
    const observed = await observeStatements(() =>
      notificationService.backfillOwnerSubscriptions(f.organizationId)
    );
    expect(observed.result.ok).toBe(true);
    const pages = observed.statements.filter(
      ({ sql }) =>
        sql.startsWith("SELECT") && sql.includes('FROM "public"."artifacts"')
    );
    expect(pages.map(({ rows: rowCount }) => rowCount)).toEqual([500, 500, 2]);
    const inserts = observed.statements.filter(({ sql }) =>
      sql.startsWith("INSERT INTO artifact_subscriptions")
    );
    expect(inserts).toHaveLength(3);
    expect(
      observed.statements.filter(({ sql }) => sql === "COMMIT")
    ).toHaveLength(3);
    await notificationService.backfillOwnerSubscriptions(f.organizationId);
    const subscriptions = await withDb((db) =>
      db.artifactSubscription.findMany({
        where: { organizationId: f.organizationId },
      })
    );
    expect(subscriptions).toHaveLength(count + 1);
    expect(
      subscriptions.filter(
        ({ origin }) => origin === ArtifactSubscriptionOrigin.Owner
      )
    ).toHaveLength(count);
    expect(
      subscriptions.find(({ artifactId }) => artifactId === f.artifactId)?.level
    ).toBe(ArtifactSubscriptionLevel.MentionsOnly);
    expect(await rows(f.organizationId)).toEqual([]);
  });

  it("reads only candidate recipient preferences and still applies disabled types", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    await notificationService.setArtifactSubscription({
      ...f.scope,
      userId: f.recipientId,
      level: ArtifactSubscriptionLevel.Subscribed,
    });
    await withDb((db) =>
      db.notificationPreference.createMany({
        data: [f.actorId, f.recipientId].map((userId) => ({
          organizationId: f.organizationId,
          userId,
          type: NotificationType.SubscribedArtifactComment,
          scopeType: NotificationPreferenceScope.User,
          enabled: false,
        })),
      })
    );
    const observed = await observeStatements(() =>
      notificationService.commentWritten({
        organizationId: f.organizationId,
        commentId: f.commentId,
      })
    );
    const preferences = observed.statements.filter(
      ({ sql }) =>
        sql.startsWith("SELECT") &&
        sql.includes('FROM "public"."notification_preferences"')
    );
    expect(preferences).toHaveLength(1);
    expect(preferences[0]?.rows).toBe(1);
    expect(preferences[0]?.values).toContain(f.recipientId);
    expect(preferences[0]?.values).not.toContain(f.actorId);
    expect(await rows(f.organizationId)).toEqual([]);
  });
});
