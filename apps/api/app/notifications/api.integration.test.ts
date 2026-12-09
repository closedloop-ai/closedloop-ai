import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ArtifactSubscriptionLevel,
  NotificationActorKind,
  NotificationCategory,
  NotificationDeviceKind,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import {
  type NotificationListQuery,
  NotificationPreset,
  NotificationStateField,
} from "@repo/api/src/types/notification-api";
import { type Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it } from "vitest";
import {
  addComment,
  createNotificationFixture,
} from "@/__tests__/support/notifications/service-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { notificationDeviceService } from "./device-service";
import { notificationReadService } from "./read-service";
import { notificationSettingsService } from "./settings-service";
import { notificationStateService } from "./state-service";

const tracker = createCommittedTestOrganizationTracker();
const orgs: string[] = [];
const suite = keys().DATABASE_URL ? describe : describe.skip;

suite("notification API database contracts", () => {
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

  it("pages tied activity without gaps or duplicates and ANDs filters", async () => {
    const f = await fixture();
    const at = new Date("2026-01-01T00:00:00Z");
    const projectId = await createTestProject(f.organizationId, f.actorId);
    await withDb((db) =>
      db.artifact.update({ where: { id: f.artifactId }, data: { projectId } })
    );
    const a = await insert(f, { lastActivityAt: at, projectId });
    const b = await insert(f, { lastActivityAt: at, threadId: null });
    const archived = await insert(f, { archivedAt: at, threadId: null });
    const first = await notificationReadService.list(f.scope, { limit: 1 });
    expect(first.ok).toBe(true);
    if (!first.ok) {
      throw new Error("list failed");
    }
    expect(first.value.nextCursor).not.toBeNull();
    const second = await notificationReadService.list(f.scope, {
      limit: 1,
      cursor: first.value.nextCursor ?? undefined,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) {
      throw new Error("list failed");
    }
    expect(
      new Set(
        [...first.value.items, ...second.value.items].map((row) => row.id)
      )
    ).toEqual(new Set([a.id, b.id]));
    expect(second.value.nextCursor).toBeNull();
    expect(await listIds(f, { archived: true })).toEqual([archived.id]);
    expect(new Set(await listIds(f, { projectId: [projectId] }))).toEqual(
      new Set([a.id, b.id])
    );
    expect(
      new Set(
        await listIds(f, {
          projectId: [projectId],
          unread: true,
          artifactType: [ArtifactType.Branch],
        })
      )
    ).toEqual(new Set([a.id, b.id]));
    for (const filters of [
      { unread: true },
      { category: [NotificationCategory.Direct] },
      { type: [NotificationType.Mention] },
      { artifactType: [ArtifactType.Branch] },
      { bookmarked: false },
      { archived: false },
      { preset: NotificationPreset.DirectMentions },
      {
        unread: true,
        category: [NotificationCategory.Direct],
        type: [NotificationType.Mention],
        artifactType: [ArtifactType.Branch],
        bookmarked: false,
      },
    ]) {
      expect(new Set(await listIds(f, filters))).toEqual(new Set([a.id, b.id]));
    }
    for (const filters of [
      { category: [NotificationCategory.Conversation] },
      { artifactType: [ArtifactType.Session] },
      { type: [NotificationType.ThreadReply] },
      { bookmarked: true },
      { unread: false },
    ]) {
      expect(await listIds(f, filters)).toEqual([]);
    }
    expect(
      await listIds(f, { unread: false, type: [NotificationType.Mention] })
    ).toEqual([]);
    expect(
      await listIds(f, {
        type: [NotificationType.ThreadReply],
        preset: NotificationPreset.DirectMentions,
      })
    ).toEqual([]);
    expect(
      new Set(
        await listIds(f, {
          type: [NotificationType.ThreadReply, NotificationType.Mention],
          artifactType: [ArtifactType.Session, ArtifactType.Branch],
        })
      )
    ).toEqual(new Set([a.id, b.id]));
    expect(
      await listIds(f, {
        type: [NotificationType.ThreadReply, NotificationType.ReviewRequest],
      })
    ).toEqual([]);
  });

  it("From matches live earlier commenters and uses actor for threadless rows", async () => {
    const f = await fixture();
    const earlier = await createTestUser(f.organizationId);
    const comment = await addComment(f, earlier.id);
    const threaded = await insert(f);
    const direct = await insert(f, { threadId: null, actorId: earlier.id });
    const documentMention = await insert(f, {
      threadId: `doc:${f.artifactId}:${f.recipientId}`,
      actorId: earlier.id,
    });
    expect(new Set(await listIds(f, { from: [earlier.id] }))).toEqual(
      new Set([threaded.id, direct.id, documentMention.id])
    );
    await withDb((db) =>
      db.comment.update({
        where: { id: comment.id },
        data: { deletedAt: new Date() },
      })
    );
    expect(new Set(await listIds(f, { from: [earlier.id] }))).toEqual(
      new Set([direct.id, documentMention.id])
    );
    expect(await listIds(f, { from: [f.actorId] })).toEqual([threaded.id]);
  });

  it("reports the artifact slug and the live replies after the first comment", async () => {
    const f = await fixture();
    const other = await createTestUser(f.organizationId);
    await withDb((db) =>
      db.artifact.update({
        where: { id: f.artifactId },
        data: { slug: "BR-7" },
      })
    );
    await addComment(f, f.actorId);
    const second = await addComment(f, other.id);
    await addComment(f, other.id);
    const threaded = await insert(f);
    const synthetic = await insert(f, {
      threadId: `doc:${f.artifactId}:${f.recipientId}`,
    });
    const read = async () => {
      const page = await notificationReadService.list(f.scope, { limit: 50 });
      if (!page.ok) {
        throw new Error("list failed");
      }
      return new Map(page.value.items.map((item) => [item.id, item]));
    };

    const before = await read();
    expect(before.get(threaded.id)).toMatchObject({
      artifact: { slug: "BR-7" },
      replyCount: 3,
    });
    expect(before.get(synthetic.id)).not.toHaveProperty("replyCount");

    await withDb((db) =>
      db.comment.update({
        where: { id: second.id },
        data: { deletedAt: new Date() },
      })
    );
    expect((await read()).get(threaded.id)).toMatchObject({ replyCount: 2 });
  });

  it("reports a branch's canonical pull request number on rows and in My Artifacts", async () => {
    const f = await fixture();
    await withDb(async (db) => {
      await db.branchDetail.create({
        data: {
          artifactId: f.artifactId,
          organizationId: f.organizationId,
          repositoryFullName: "acme/web",
          branchName: "feat/x",
        },
        select: { artifactId: true },
      });
      const pullRequestIds = new Map<number, string>();
      for (const number of [11, 14, 12]) {
        const created = await db.pullRequestDetail.create({
          data: {
            branchArtifactId: f.artifactId,
            organizationId: f.organizationId,
            repositoryFullName: "acme/web",
            number,
            additions: 10,
            deletions: 2,
            changedFiles: 1,
            title: `PR ${number}`,
            htmlUrl: `https://example.test/pr/${number}`,
          },
          select: { id: true },
        });
        pullRequestIds.set(number, created.id);
      }
      await db.branchDetail.update({
        where: { artifactId: f.artifactId },
        data: { currentPullRequestDetailId: pullRequestIds.get(14) },
        select: { artifactId: true },
      });
      await db.artifact.update({
        where: { id: f.artifactId },
        data: { assigneeId: f.recipientId },
        select: { id: true },
      });
    });
    await insert(f);

    const listed = await notificationReadService.list(f.scope, { limit: 50 });
    const mine = await notificationReadService.myArtifacts(f.scope, {
      limit: 50,
    });

    expect(listed.ok && listed.value.items[0]?.artifact?.prNumber).toBe(14);
    expect(
      mine.ok && mine.value.items.find((row) => row.id === f.artifactId)
    ).toMatchObject({ prNumber: 14 });
  });

  it("owned-by-me follows current ownership", async () => {
    const f = await fixture();
    const row = await insert(f);
    expect(await listIds(f, { preset: NotificationPreset.OwnedByMe })).toEqual(
      []
    );
    await withDb((db) =>
      db.artifact.update({
        where: { id: f.artifactId },
        data: { assigneeId: f.recipientId },
      })
    );
    expect(await listIds(f, { preset: NotificationPreset.OwnedByMe })).toEqual([
      row.id,
    ]);
    await withDb((db) =>
      db.artifact.update({
        where: { id: f.artifactId },
        data: { assigneeId: f.actorId },
      })
    );
    expect(await listIds(f, { preset: NotificationPreset.OwnedByMe })).toEqual(
      []
    );
  });

  it("keeps mutations idempotent, the badge consistent, and tenants and recipients isolated", async () => {
    const f = await fixture();
    const other = await fixture();
    const row = await insert(f);
    const foreign = await insert(other);
    const wrongOrg = { ...f.scope, organizationId: other.organizationId };
    expect(await notificationReadService.get(wrongOrg, row.id)).toBeNull();
    expect(
      await notificationReadService.get(
        { ...f.scope, userId: f.actorId },
        row.id
      )
    ).toBeNull();
    expect(await notificationReadService.unreadCount(wrongOrg)).toBe(0);
    expect(await notificationReadService.list(wrongOrg, { limit: 50 })).toEqual(
      { ok: true, value: { items: [], nextCursor: null } }
    );
    for (const scope of [wrongOrg, { ...f.scope, userId: f.actorId }]) {
      expect(
        await notificationStateService.mutate(scope, {
          field: NotificationStateField.Read,
          value: true,
          target: { ids: [row.id] },
        })
      ).toEqual({ ok: true, value: { changed: 0 } });
    }
    expect(await notificationReadService.unreadCount(f.scope)).toBe(1);
    for (const field of Object.values(NotificationStateField)) {
      expect(
        await notificationStateService.mutate(f.scope, {
          field,
          value: true,
          target: { ids: [row.id, foreign.id] },
        })
      ).toEqual({ ok: true, value: { changed: 1 } });
      expect(
        await notificationStateService.mutate(f.scope, {
          field,
          value: true,
          target: { ids: [row.id] },
        })
      ).toEqual({ ok: true, value: { changed: 0 } });
    }
    expect(await notificationReadService.unreadCount(f.scope)).toBe(0);
    expect(await notificationReadService.unreadCount(other.scope)).toBe(1);
    await notificationStateService.mutate(f.scope, {
      field: NotificationStateField.Read,
      value: false,
      target: { all: true, filters: { archived: true } },
    });
    expect(await notificationReadService.unreadCount(f.scope)).toBe(0);
    await notificationStateService.mutate(f.scope, {
      field: NotificationStateField.Archived,
      value: false,
      target: { all: true, filters: { archived: true, bookmarked: true } },
    });
    expect(await notificationReadService.unreadCount(f.scope)).toBe(1);
  });

  it("deletes only the caller's own notification", async () => {
    const f = await fixture();
    const other = await fixture();
    const row = await insert(f);
    const foreign = await insert(other);
    for (const scope of [
      { ...f.scope, organizationId: other.organizationId },
      { ...f.scope, userId: f.actorId },
    ]) {
      expect((await notificationStateService.remove(scope, row.id)).ok).toBe(
        false
      );
    }
    expect(await notificationReadService.get(f.scope, row.id)).not.toBeNull();

    expect(await notificationStateService.remove(f.scope, row.id)).toEqual({
      ok: true,
      value: { changed: 1 },
    });
    expect(await notificationReadService.get(f.scope, row.id)).toBeNull();
    expect(
      await notificationReadService.get(other.scope, foreign.id)
    ).not.toBeNull();
    expect((await notificationStateService.remove(f.scope, row.id)).ok).toBe(
      false
    );
  });

  it("keeps the activity already read when a later reply makes the row unread again", async () => {
    const f = await fixture();
    const row = await insert(f);
    expect(
      (await notificationReadService.get(f.scope, row.id))?.readThroughAt
    ).toBeUndefined();

    await notificationStateService.mutate(f.scope, {
      field: NotificationStateField.Read,
      value: true,
      target: { ids: [row.id] },
    });
    const read = await notificationReadService.get(f.scope, row.id);
    expect(read?.readThroughAt).toBe(read?.lastActivityAt);

    const later = new Date(Date.parse(read?.lastActivityAt ?? "") + 60_000);
    await withDb((db) =>
      db.notification.update({
        where: { id: row.id },
        data: { readAt: null, lastActivityAt: later },
      })
    );
    const reopened = await notificationReadService.get(f.scope, row.id);
    expect(reopened?.readAt).toBeNull();
    expect(reopened?.readThroughAt).toBe(read?.lastActivityAt);

    await notificationStateService.mutate(f.scope, {
      field: NotificationStateField.Read,
      value: false,
      target: { ids: [row.id] },
    });
    expect(
      (await notificationReadService.get(f.scope, row.id))?.readThroughAt
    ).toBe(read?.lastActivityAt);

    await notificationStateService.mutate(f.scope, {
      field: NotificationStateField.Read,
      value: true,
      target: { ids: [row.id] },
    });
    expect(
      (await notificationReadService.get(f.scope, row.id))?.readThroughAt
    ).toBe(later.toISOString());
  });

  it("keeps a deleted-artifact row mutable but strips its inaccessible content", async () => {
    const f = await fixture();
    const projectId = await createTestProject(f.organizationId, f.actorId);
    await withDb((db) =>
      db.artifact.update({
        where: { id: f.artifactId },
        data: { assigneeId: f.recipientId, projectId },
      })
    );
    const row = await insert(f, { projectId, threadId: null });
    await withDb((db) => db.artifact.delete({ where: { id: f.artifactId } }));
    const projectNotification = await insert(f, {
      artifactId: null,
      artifactType: null,
      projectId,
      threadId: null,
    });
    expect(await notificationReadService.get(f.scope, row.id)).toMatchObject({
      noLongerAccessible: true,
      artifact: null,
      payload: null,
      threadId: null,
      commentId: null,
      actor: null,
      source: NotificationSource.Native,
      readAt: null,
      archivedAt: null,
      bookmarkedAt: null,
      createdAt: expect.any(String),
      lastActivityAt: expect.any(String),
    });
    expect(
      await notificationReadService.get(f.scope, projectNotification.id)
    ).toMatchObject({
      artifact: null,
      project: { id: projectId, name: "Test Project", teamId: null },
    });
    const team = await withDb((db) =>
      db.team.create({
        data: {
          organizationId: f.organizationId,
          name: "Team",
          slug: `team-${projectId}`,
        },
      })
    );
    await withDb((db) =>
      db.projectTeam.create({ data: { projectId, teamId: team.id } })
    );
    expect(
      await notificationReadService.get(f.scope, projectNotification.id)
    ).toMatchObject({ project: { id: projectId, teamId: team.id } });
    expect(
      await notificationReadService.get(f.scope, row.id)
    ).not.toHaveProperty("project");
    expect(new Set(await listIds(f, {}))).toEqual(
      new Set([row.id, projectNotification.id])
    );
    expect(await notificationReadService.unreadCount(f.scope)).toBe(2);
    for (const filters of [
      { artifactType: [ArtifactType.Branch] },
      { preset: NotificationPreset.OwnedByMe },
    ]) {
      expect(await listIds(f, filters)).toEqual([]);
    }
    expect(await listIds(f, { projectId: [projectId] })).toEqual([
      projectNotification.id,
    ]);
    expect(await listIds(f, { from: [f.actorId] })).toEqual([
      projectNotification.id,
    ]);
    await notificationStateService.mutate(f.scope, {
      field: NotificationStateField.Read,
      value: true,
      target: { ids: [row.id] },
    });
    await notificationStateService.mutate(f.scope, {
      field: NotificationStateField.Archived,
      value: true,
      target: { ids: [row.id] },
    });
    expect(await notificationReadService.get(f.scope, row.id)).toMatchObject({
      readAt: expect.any(String),
      archivedAt: expect.any(String),
      noLongerAccessible: true,
    });
  });

  it("stores opt-out, restores subscription, and leaves thread subscriptions alone", async () => {
    const f = await fixture();
    await withDb((db) =>
      db.threadSubscription.create({
        data: { ...f.scope, threadId: f.threadId },
      })
    );
    expect(
      await notificationSettingsService.subscribe(
        f.scope,
        f.artifactId,
        ArtifactSubscriptionLevel.MentionsOnly
      )
    ).toEqual({
      ok: true,
      value: { level: ArtifactSubscriptionLevel.MentionsOnly },
    });
    expect(
      await notificationSettingsService.subscription(f.scope, f.artifactId)
    ).toEqual({ level: ArtifactSubscriptionLevel.MentionsOnly });
    expect(
      await withDb((db) => db.threadSubscription.count({ where: f.scope }))
    ).toBe(1);
    await notificationSettingsService.subscribe(
      f.scope,
      f.artifactId,
      ArtifactSubscriptionLevel.Subscribed
    );
    expect(
      await notificationSettingsService.subscription(f.scope, f.artifactId)
    ).toEqual({ level: ArtifactSubscriptionLevel.Subscribed });
    await notificationSettingsService.unsubscribeThread(f.scope, f.threadId);
    expect(
      await withDb((db) => db.threadSubscription.count({ where: f.scope }))
    ).toBe(0);
  });

  it("reports locked preferences without storing them", async () => {
    const f = await fixture();
    expect(
      await notificationSettingsService.setPreference(f.scope, {
        type: NotificationType.Mention,
        enabled: false,
      })
    ).toEqual({
      ok: true,
      value: { type: NotificationType.Mention, enabled: true, ignored: true },
    });
    expect(await notificationSettingsService.preferences(f.scope)).toEqual([]);
    await notificationSettingsService.setPreference(f.scope, {
      type: NotificationType.ThreadReply,
      enabled: false,
    });
    expect(await notificationSettingsService.preferences(f.scope)).toEqual([
      expect.objectContaining({
        type: NotificationType.ThreadReply,
        enabled: false,
      }),
    ]);
  });

  it("returns owned artifacts of every type including an unprojected session without writing notifications", async () => {
    const f = await fixture();
    const projectId = await createTestProject(f.organizationId, f.actorId);
    const statusesByType = new Map(
      Object.values(ArtifactType).map((type) => [type, `status-${type}`])
    );
    for (const type of Object.values(ArtifactType)) {
      await withDb((db) =>
        db.artifact.create({
          data: {
            organizationId: f.organizationId,
            assigneeId: f.recipientId,
            type,
            name: type,
            projectId:
              type === ArtifactType.Session ||
              type === ArtifactType.StorybookStory
                ? null
                : projectId,
            status: statusesByType.get(type) ?? "fixture",
          },
        })
      );
    }
    const result = await notificationReadService.myArtifacts(f.scope, {
      limit: 50,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("artifact list failed");
    }
    expect(new Set(result.value.items.map((row) => row.type))).toEqual(
      new Set(Object.values(ArtifactType))
    );
    expect(
      result.value.items.find((row) => row.type === ArtifactType.Session)
        ?.project
    ).toBeNull();
    const document = result.value.items.find(
      (row) => row.type === ArtifactType.Document
    );
    expect(document?.slug).toBeNull();
    await withDb((db) =>
      db.artifact.update({
        where: { id: document?.id },
        data: { slug: "DOC-9" },
      })
    );
    const withSlug = await notificationReadService.myArtifacts(f.scope, {
      limit: 50,
    });
    expect(
      withSlug.ok &&
        withSlug.value.items.find((row) => row.id === document?.id)?.slug
    ).toBe("DOC-9");
    for (const type of Object.values(ArtifactType)) {
      const filtered = await notificationReadService.myArtifacts(f.scope, {
        artifactType: type,
        limit: 50,
      });
      expect(filtered).toMatchObject({
        ok: true,
        value: { items: [{ type }] },
      });
    }
    const projectOnly = await notificationReadService.myArtifacts(f.scope, {
      projectId,
      limit: 50,
    });
    expect(projectOnly.ok && projectOnly.value.items).toHaveLength(3);
    const combined = await notificationReadService.myArtifacts(f.scope, {
      projectId,
      artifactType: ArtifactType.Branch,
      limit: 50,
    });
    expect(combined).toMatchObject({
      ok: true,
      value: { items: [{ type: ArtifactType.Branch, projectId }] },
    });
    const statusFiltered = await notificationReadService.myArtifacts(f.scope, {
      status: [
        statusesByType.get(ArtifactType.Branch) ?? "",
        statusesByType.get(ArtifactType.Session) ?? "",
      ],
      limit: 50,
    });
    expect(statusFiltered.ok).toBe(true);
    if (!statusFiltered.ok) {
      throw new Error("status-filtered artifact list failed");
    }
    expect(
      new Set(statusFiltered.value.items.map((row) => row.status))
    ).toEqual(
      new Set([
        `status-${ArtifactType.Branch}`,
        `status-${ArtifactType.Session}`,
      ])
    );
    expect(new Set(statusFiltered.value.statuses)).toEqual(
      new Set(Object.values(ArtifactType).map((type) => `status-${type}`))
    );
    const statusCombined = await notificationReadService.myArtifacts(f.scope, {
      artifactType: ArtifactType.Branch,
      projectId,
      status: [`status-${ArtifactType.Branch}`],
      limit: 50,
    });
    expect(statusCombined.ok).toBe(true);
    if (!statusCombined.ok) {
      throw new Error("combined status-filtered artifact list failed");
    }
    expect(
      statusCombined.value.items.map((row) => ({
        projectId: row.projectId,
        status: row.status,
        type: row.type,
      }))
    ).toEqual([
      {
        projectId,
        status: `status-${ArtifactType.Branch}`,
        type: ArtifactType.Branch,
      },
    ]);
    await withDb((db) =>
      db.artifact.create({
        data: {
          organizationId: f.organizationId,
          assigneeId: f.actorId,
          type: ArtifactType.Document,
          name: "foreign status",
          status: "foreign-only",
        },
      })
    );
    const ownStatuses = await notificationReadService.myArtifacts(f.scope, {
      limit: 50,
    });
    expect(ownStatuses).toMatchObject({
      ok: true,
      value: { statuses: expect.not.arrayContaining(["foreign-only"]) },
    });
    const other = await fixture();
    expect(
      await notificationReadService.myArtifacts(
        { ...f.scope, organizationId: other.organizationId },
        { limit: 50 }
      )
    ).toEqual({
      ok: true,
      value: { items: [], nextCursor: null, statuses: [] },
    });
    expect(await notificationReadService.unreadCount(f.scope)).toBe(0);
  });

  it("registers, refreshes, lists and revokes a stable per-user device idempotently", async () => {
    const f = await fixture();
    const other = await fixture();
    const input = {
      id: crypto.randomUUID(),
      kind: NotificationDeviceKind.Desktop,
      token: "test-device",
      platform: "darwin",
      enabled: true,
    };
    await notificationDeviceService.register(f.scope, input);
    await notificationDeviceService.register(f.scope, input);
    expect(await notificationDeviceService.list(f.scope)).toHaveLength(1);
    expect(
      (await notificationDeviceService.register(other.scope, input)).ok
    ).toBe(false);
    expect(
      (
        await notificationDeviceService.register(
          { ...f.scope, organizationId: other.organizationId },
          input
        )
      ).ok
    ).toBe(false);
    expect(
      (
        await notificationDeviceService.register(
          { ...f.scope, userId: f.actorId },
          input
        )
      ).ok
    ).toBe(false);
    await notificationDeviceService.revoke(other.scope, input.id);
    expect(await notificationDeviceService.list(f.scope)).toEqual([
      expect.objectContaining({ enabled: true, revokedAt: null }),
    ]);
    await notificationDeviceService.revoke(f.scope, input.id);
    await notificationDeviceService.revoke(f.scope, input.id);
    expect(await notificationDeviceService.list(f.scope)).toEqual([
      expect.objectContaining({
        enabled: false,
        revokedAt: expect.any(String),
      }),
    ]);
  });
});

async function fixture() {
  const f = await createNotificationFixture(tracker, orgs);
  return {
    ...f,
    scope: { organizationId: f.organizationId, userId: f.recipientId },
  };
}
function insert(
  f: Awaited<ReturnType<typeof fixture>>,
  overrides: Partial<Prisma.NotificationUncheckedCreateInput> = {}
) {
  return withDb((db) =>
    db.notification.create({
      data: {
        organizationId: f.organizationId,
        recipientId: f.recipientId,
        type: NotificationType.Mention,
        category: NotificationCategory.Direct,
        source: NotificationSource.Native,
        artifactId: f.artifactId,
        artifactType: ArtifactType.Branch,
        threadId: f.threadId,
        actorId: f.actorId,
        actorKind: NotificationActorKind.User,
        payload: { snippet: "private" },
        ...overrides,
      },
    })
  );
}
async function listIds(
  f: Awaited<ReturnType<typeof fixture>>,
  filters: Omit<NotificationListQuery, "limit">
) {
  const result = await notificationReadService.list(f.scope, {
    ...filters,
    limit: 50,
  });
  if (!result.ok) {
    throw new Error("list failed");
  }
  return result.value.items.map((row) => row.id);
}
