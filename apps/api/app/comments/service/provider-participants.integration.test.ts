import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  applyInput,
  at,
  issueCommentEvent,
  seedGitHubCommentScope,
  storedComment,
} from "@/__tests__/support/comments/github-apply-external.test-fixtures";
import { createNotificationFixture } from "@/__tests__/support/notifications/service-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { applyExternal } from "./github/apply-external";

vi.mock("@/lib/notification-write-effects", () => ({
  scheduleNotificationWrite: vi.fn(),
}));
const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;
suite("provider source membership", () => {
  afterAll(async () => {
    await withDb((db) =>
      db.threadSubscription.deleteMany({
        where: { organizationId: { in: orgs } },
      })
    );
    await tracker.cleanup();
  });
  it("enrolls a linked GitHub author on accepted create but not replay or body edit after unsubscribe", async () => {
    const f = await createNotificationFixture(tracker, orgs);
    const scope = await seedGitHubCommentScope(f.organizationId);
    const event = issueCommentEvent(77_113_954);
    if (!event.comment.author) {
      throw new Error("fixture missing");
    }
    const login = event.comment.author.login;
    if (!login) {
      throw new Error("fixture login missing");
    }
    await withDb((db) =>
      db.gitHubUserConnection.create({
        data: {
          organizationId: f.organizationId,
          userId: f.actorId,
          githubUserId: String(event.comment.author?.id),
          login,
          normalizedLogin: login.toLowerCase(),
        },
        select: { id: true },
      })
    );
    await applyExternal(applyInput(scope, [event]));
    const stored = await storedComment(scope, 77_113_954);
    if (!stored) {
      throw new Error("fixture missing");
    }
    expect(
      await withDb((db) =>
        db.threadSubscription.findMany({ where: { threadId: stored.threadId } })
      )
    ).toMatchObject([{ userId: f.actorId }]);
    await withDb((db) =>
      db.threadSubscription.deleteMany({ where: { threadId: stored.threadId } })
    );
    await applyExternal(applyInput(scope, [event]));
    await applyExternal(
      applyInput(scope, [
        issueCommentEvent(77_113_954, {
          bodyMarkdown: "edited",
          providerUpdatedAt: at(10),
        }),
      ])
    );
    expect(
      await withDb((db) =>
        db.threadSubscription.count({ where: { threadId: stored.threadId } })
      )
    ).toBe(0);
  });
});
