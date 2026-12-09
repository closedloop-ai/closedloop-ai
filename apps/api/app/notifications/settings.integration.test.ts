import { randomUUID } from "node:crypto";
import {
  ArtifactSubscriptionLevel,
  NotificationType,
} from "@repo/api/src/types/notification";
import { Result, Status } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it } from "vitest";
import { createNotificationFixture } from "@/__tests__/support/notifications/service-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { notificationService } from "./service";

const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;
suite("notification settings write results", () => {
  afterAll(async () => {
    await withDb(async (db) => {
      await db.notificationPreference.deleteMany({
        where: { organizationId: { in: orgs } },
      });
      await db.artifactSubscription.deleteMany({
        where: { organizationId: { in: orgs } },
      });
    });
    await tracker.cleanup();
  });
  it("reports missing and cross-organization targets instead of acknowledging ignored writes", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    const other = await createNotificationFixture(tracker, orgs);
    const foreignProject = await withDb((db) =>
      db.project.create({
        data: {
          organizationId: other.organizationId,
          createdById: other.actorId,
          name: "other project",
        },
      })
    );
    expect(
      await notificationService.setPreference({
        organizationId: f.organizationId,
        userId: f.recipientId,
        projectId: foreignProject.id,
        type: NotificationType.ThreadReply,
        enabled: false,
      })
    ).toEqual(Result.err(Status.NotFound));
    for (const userId of [randomUUID(), other.recipientId]) {
      expect(
        await notificationService.setPreference({
          organizationId: f.organizationId,
          userId,
          type: NotificationType.ThreadReply,
          enabled: false,
        })
      ).toEqual(Result.err(Status.NotFound));
      expect(
        await notificationService.setArtifactSubscription({
          ...f.scope,
          userId,
          level: ArtifactSubscriptionLevel.Subscribed,
        })
      ).toEqual(Result.err(Status.NotFound));
    }
    for (const artifactId of [randomUUID(), other.artifactId]) {
      expect(
        await notificationService.setArtifactSubscription({
          ...f.scope,
          artifactId,
          userId: f.recipientId,
          level: ArtifactSubscriptionLevel.Subscribed,
        })
      ).toEqual(Result.err(Status.NotFound));
    }
    expect(
      await notificationService.setPreference({
        organizationId: f.organizationId,
        userId: f.recipientId,
        projectId: randomUUID(),
        type: NotificationType.ThreadReply,
        enabled: false,
      })
    ).toEqual(Result.err(Status.NotFound));
    expect(
      await notificationService.setPreference({
        organizationId: randomUUID(),
        userId: f.recipientId,
        type: NotificationType.ThreadReply,
        enabled: false,
      })
    ).toEqual(Result.err(Status.NotFound));
  });
  it("acknowledges persisted settings and rejects mandatory notification overrides", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    expect(
      await notificationService.setPreference({
        organizationId: f.organizationId,
        userId: f.recipientId,
        type: NotificationType.ThreadReply,
        enabled: false,
      })
    ).toEqual(Result.ok(undefined));
    expect(
      await notificationService.setArtifactSubscription({
        ...f.scope,
        userId: f.recipientId,
        level: ArtifactSubscriptionLevel.MentionsOnly,
      })
    ).toEqual(Result.ok(undefined));
    expect(
      await notificationService.setPreference({
        organizationId: f.organizationId,
        userId: f.recipientId,
        type: NotificationType.Mention,
        enabled: false,
      })
    ).toEqual(Result.err(Status.BadRequest));
    expect(
      await withDb((db) =>
        db.notificationPreference.findMany({
          where: { organizationId: f.organizationId },
        })
      )
    ).toMatchObject([{ enabled: false, type: NotificationType.ThreadReply }]);
    expect(
      await withDb((db) =>
        db.artifactSubscription.findMany({
          where: { organizationId: f.organizationId },
        })
      )
    ).toMatchObject([{ level: ArtifactSubscriptionLevel.MentionsOnly }]);
  });
});
