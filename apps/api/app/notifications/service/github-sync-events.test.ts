import { NotificationType } from "@repo/api/src/types/notification";
import type * as database from "@repo/database";
import type { TransactionClient } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  write: vi.fn(),
  memberships: vi.fn(),
  artifact: vi.fn(),
  subscriptions: vi.fn(),
  preferences: vi.fn(),
  users: vi.fn(),
  recipient: vi.fn(),
  organization: vi.fn(),
}));
vi.mock("@repo/database", async (importOriginal) => {
  const original = await importOriginal<typeof database>();
  const db = {
    artifact: { findFirst: mocks.artifact },
    artifactSubscription: { findMany: mocks.subscriptions },
    notificationPreference: { findMany: mocks.preferences },
    user: { findMany: mocks.users, findFirst: mocks.recipient },
    organization: { findFirst: mocks.organization },
  };
  const withDb = Object.assign((fn: (value: unknown) => unknown) => fn(db), {
    tx: (fn: (value: unknown) => unknown) => fn(db),
  });
  return { ...original, withDb };
});
vi.mock("@/lib/auth/clerk-service", () => ({
  clerkService: { listOrganizationMemberships: mocks.memberships },
}));
vi.mock("./write", () => ({ writeNotifications: mocks.write }));
vi.mock("@/lib/session-pr-links-chunking", () => ({
  readInIdChunks: (ids: string[], read: (ids: string[]) => unknown) =>
    ids.length ? read(ids) : [],
}));

import { githubSyncNotificationService } from "./github-sync-events";

const tx = {
  artifact: { findFirst: mocks.artifact },
  artifactSubscription: { findMany: mocks.subscriptions },
  notificationPreference: { findMany: mocks.preferences },
  user: { findMany: mocks.users, findFirst: mocks.recipient },
} as unknown as TransactionClient;
const input = {
  organizationId: "org-a",
  artifactId: "issue-a",
  eventKey: "issue-a:revision-2",
  type: NotificationType.ArtifactStatusChange,
  occurredAt: new Date("2026-12-04T12:00:00Z"),
  isInitialImport: false,
  isEcho: false,
};

beforeEach(() => {
  mocks.write.mockResolvedValue(undefined);
  mocks.artifact.mockImplementation(({ where }) =>
    where.id === "issue-a" &&
    (!where.organizationId || where.organizationId === "org-a")
      ? { id: "issue-a", type: "DOCUMENT", projectId: "project-a" }
      : null
  );
  mocks.subscriptions.mockImplementation(({ where }) =>
    [
      {
        organizationId: "org-a",
        artifactId: "issue-a",
        userId: "on",
        level: "subscribed",
      },
      {
        organizationId: "org-a",
        artifactId: "issue-a",
        userId: "off",
        level: "subscribed",
      },
      {
        organizationId: "org-a",
        artifactId: "issue-a",
        userId: "mentions",
        level: "mentions_only",
      },
      {
        organizationId: "org-a",
        artifactId: "issue-a",
        userId: "inactive",
        level: "subscribed",
      },
      {
        organizationId: "org-b",
        artifactId: "issue-a",
        userId: "foreign",
        level: "subscribed",
      },
    ].filter(
      (row) =>
        (!where.organizationId ||
          row.organizationId === where.organizationId) &&
        row.artifactId === where.artifactId &&
        row.level === where.level &&
        row.userId !== where.userId?.not
    )
  );
  mocks.users.mockImplementation(({ where }) =>
    [
      { id: "on", organizationId: "org-a", clerkId: "admin", active: true },
      { id: "off", organizationId: "org-a", clerkId: "member", active: true },
      {
        id: "inactive",
        organizationId: "org-a",
        clerkId: "inactive",
        active: false,
      },
      {
        id: "foreign",
        organizationId: "org-b",
        clerkId: "admin",
        active: true,
      },
    ].filter(
      (row) =>
        (!where.organizationId ||
          row.organizationId === where.organizationId) &&
        (where.active === undefined || row.active === where.active) &&
        (where.id?.in ?? [row.id]).includes(row.id) &&
        (where.clerkId?.in ?? [row.clerkId]).includes(row.clerkId)
    )
  );
  mocks.recipient.mockImplementation(
    ({ where }) =>
      [
        { id: "on", organizationId: "org-a" },
        { id: "foreign", organizationId: "org-b" },
      ].find(
        (row) =>
          row.id === where.id &&
          (!where.organizationId || row.organizationId === where.organizationId)
      ) ?? null
  );
  mocks.preferences.mockResolvedValue([
    {
      userId: "off",
      type: NotificationType.ArtifactStatusChange,
      scopeId: null,
      enabled: false,
    },
  ]);
  mocks.organization.mockResolvedValue({
    clerkId: "clerk-org-a",
    slug: "closedloop",
  });
  mocks.memberships.mockResolvedValue({
    data: [
      { userId: "admin", role: "org:admin" },
      { userId: "member", role: "org:member" },
    ],
    totalCount: 2,
  });
});

describe("GitHub source notifications", () => {
  it.each([{ isInitialImport: true }, { isEcho: true }])(
    "does not notify historical or echoed activity: %s",
    async (flags) => {
      await githubSyncNotificationService.activity(tx, { ...input, ...flags });
      expect(mocks.artifact).not.toHaveBeenCalled();
      expect(mocks.write).not.toHaveBeenCalled();
    }
  );
  it("notifies active artifact subscribers respecting user preferences", async () => {
    await githubSyncNotificationService.activity(tx, input);
    expect(
      mocks.write.mock.calls[0]?.[1].map(
        (row: { recipientId: string }) => row.recipientId
      )
    ).toEqual(["on"]);
    expect(mocks.write.mock.calls[0]?.[2]).toBe(true);
  });
  it("gives a replay the same occurrence identity so the writer cannot revive it", async () => {
    await githubSyncNotificationService.activity(tx, input);
    await githubSyncNotificationService.activity(tx, input);
    const first = mocks.write.mock.calls[0]?.[1][0];
    const replay = mocks.write.mock.calls[1]?.[1][0];
    expect(first.threadId).toBe(replay.threadId);
    expect(first.occurredAt).toEqual(input.occurredAt);
    expect(mocks.write.mock.calls.every((call) => call[2] === true)).toBe(true);
  });
  it("cannot expose a different organization's artifact", async () => {
    await githubSyncNotificationService.activity(tx, {
      ...input,
      organizationId: "org-b",
    });
    expect(mocks.write).not.toHaveBeenCalled();
  });
  it("does not notify the person whose edit was observed", async () => {
    await githubSyncNotificationService.activity(tx, {
      ...input,
      actorId: "on",
    });
    expect(mocks.write.mock.calls[0]?.[1]).toEqual([]);
  });
  it("resolves current organization admins without granting access to another org", async () => {
    await githubSyncNotificationService.failure({
      organizationId: "org-a",
      eventKey: "repository-a:permission:revision-1",
      occurredAt: input.occurredAt,
    });
    expect(
      mocks.write.mock.calls[0]?.[1].map(
        (row: { recipientId: string }) => row.recipientId
      )
    ).toEqual(["on"]);
    expect(mocks.write.mock.calls[0]?.[1][0]?.type).toBe(
      NotificationType.IntegrationSyncFailure
    );
  });
  it("leaves an unavailable admin roster retryable", async () => {
    mocks.memberships.mockRejectedValue(new Error("provider unavailable"));
    await expect(
      githubSyncNotificationService.failure({
        organizationId: "org-a",
        eventKey: "failure",
        occurredAt: input.occurredAt,
      })
    ).rejects.toThrow("provider unavailable");
    expect(mocks.write).not.toHaveBeenCalled();
  });
});

it("notifies a publication author about a failed edit, once per operation", async () => {
  await githubSyncNotificationService.publicationFailure(tx, {
    organizationId: "org-a",
    artifactId: "issue-a",
    authorId: "on",
    eventKey: "operation-a:field_conflict",
    occurredAt: input.occurredAt,
  });
  expect(mocks.write.mock.calls[0]?.[1][0]).toMatchObject({
    recipientId: "on",
    artifactId: "issue-a",
    type: NotificationType.IntegrationSyncFailure,
  });
  expect(mocks.write.mock.calls[0]?.[2]).toBe(true);
});
it("does not send a publication failure to a different organization's author", async () => {
  await githubSyncNotificationService.publicationFailure(tx, {
    organizationId: "org-a",
    artifactId: "issue-a",
    authorId: "foreign",
    eventKey: "operation-a",
    occurredAt: input.occurredAt,
  });
  expect(mocks.write).not.toHaveBeenCalled();
});
