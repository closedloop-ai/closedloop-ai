import {
  ArtifactSubscriptionLevel,
  NotificationSource,
} from "@repo/api/src/types/notification";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  applyInput,
  GITHUB_TEST_AUTHOR,
  issueCommentEvent,
  seedGitHubCommentScope,
} from "@/__tests__/support/comments/github-apply-external.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { applyExternal } from "@/app/comments/service/github/apply-external";
import { notificationService } from "./service";

vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));
const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;

suite("imported GitHub notification actors", () => {
  afterAll(async () => {
    await withDb.tx(async (tx) => {
      const where = { organizationId: { in: orgs } };
      await tx.notification.deleteMany({ where });
      await tx.artifactSubscription.deleteMany({ where });
      await tx.threadSubscription.deleteMany({ where });
    });
    await tracker.cleanup();
  });
  it.each([
    { type: "User", expected: 1 },
    { type: "Bot", expected: 0 },
  ])(
    "$type imported actor produces $expected notification",
    async ({ type, expected }) => {
      const organizationId = await tracker.create();
      orgs.push(organizationId);
      const scope = await seedGitHubCommentScope(organizationId);
      const recipient = await createTestUser(organizationId);
      await notificationService.setArtifactSubscription({
        organizationId,
        artifactId: scope.branchArtifactId,
        userId: recipient.id,
        level: ArtifactSubscriptionLevel.Subscribed,
      });
      const imported = await applyExternal(
        applyInput(scope, [
          issueCommentEvent(19_354 + expected, {
            author: { ...GITHUB_TEST_AUTHOR, type },
          }),
        ])
      );
      const comment = await withDb((db) =>
        db.comment.findFirst({
          where: {
            threadId: { in: imported.changedThreadIds },
            thread: { organizationId },
          },
          select: { id: true },
        })
      );
      if (!comment) {
        throw new Error("missing imported comment");
      }
      await notificationService.commentWritten({
        organizationId,
        commentId: comment.id,
      });
      const notifications = await withDb((db) =>
        db.notification.findMany({ where: { organizationId } })
      );
      expect(notifications).toHaveLength(expected);
      if (expected) {
        expect(notifications[0]?.source).toBe(NotificationSource.External);
      }
    }
  );
});
