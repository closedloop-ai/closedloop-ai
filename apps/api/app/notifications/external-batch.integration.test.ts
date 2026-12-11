import {
  ArtifactSubscriptionLevel,
  NotificationSource,
} from "@repo/api/src/types/notification";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { waitUntil } from "@vercel/functions";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  applyInput,
  issueCommentEvent,
  seedGitHubCommentScope,
} from "@/__tests__/support/comments/github-apply-external.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { applyExternal } from "@/app/comments/service/github/apply-external";
import { DB_FANOUT_MAX_CONCURRENCY } from "@/lib/db-fanout";
import { notificationService } from "./service";

vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));
vi.mock("./service/written", () => ({ notificationsWritten: vi.fn() }));
const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;
suite("external notification batch wiring", () => {
  afterAll(async () => {
    await withDb.tx(async (tx) => {
      const where = { organizationId: { in: orgs } };
      await tx.notification.deleteMany({ where });
      await tx.artifactSubscription.deleteMany({ where });
      await tx.threadSubscription.deleteMany({ where });
    });
    await tracker.cleanup();
  });
  it("schedules one write for a historical import batch and nothing on replay", async () => {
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
    const count = DB_FANOUT_MAX_CONCURRENCY + 1;
    const historical = new Date("2020-01-01T00:00:00Z");
    const input = applyInput(
      scope,
      Array.from({ length: count }, (_, index) =>
        issueCommentEvent(93_000 + index, {
          createdAt: historical,
          providerUpdatedAt: historical,
        })
      )
    );
    const effects: (() => void)[] = [];
    await applyExternal(input, (effect) => effects.push(effect));
    expect(effects).toHaveLength(1);
    expect(waitUntil).not.toHaveBeenCalled();
    effects[0]?.();
    expect(waitUntil).toHaveBeenCalledOnce();
    await vi.mocked(waitUntil).mock.calls[0]?.[0];
    const notifications = await withDb((db) =>
      db.notification.findMany({
        where: { organizationId, recipientId: recipient.id },
      })
    );
    expect(notifications).toHaveLength(count);
    expect(
      notifications.every((row) => row.source === NotificationSource.External)
    ).toBe(true);
    effects.length = 0;
    vi.mocked(waitUntil).mockClear();
    await applyExternal(input, (effect) => effects.push(effect));
    expect(effects).toHaveLength(0);
    expect(waitUntil).not.toHaveBeenCalled();
    expect(
      await withDb((db) =>
        db.notification.count({
          where: { organizationId, recipientId: recipient.id },
        })
      )
    ).toBe(count);
  });
});
