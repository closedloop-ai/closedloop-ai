import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  NotificationCategory,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  tx: {
    notification: { findFirst: vi.fn() },
    artifact: { findMany: vi.fn() },
    user: { findMany: vi.fn() },
    project: { findMany: vi.fn() },
  },
}));
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  withDb: { tx: (fn: (tx: typeof h.tx) => unknown) => fn(h.tx) },
}));
vi.mock("./thread-facts", () => ({
  threadFactsByNotification: () => Promise.resolve(new Map()),
}));
vi.mock("@/app/branches/branch-canonical-pull-request-cloud", () => ({
  readCloudBranchCanonicalPullRequests: () => Promise.resolve(new Map()),
}));

import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";
import { notificationReadService } from "./read-service";

const scope = {
  organizationId: "01900000-0000-7000-8000-000000000001",
  userId: "01900000-0000-7000-8000-000000000002",
};
const artifactId = "01900000-0000-7000-8000-000000000003";

beforeEach(() => {
  vi.clearAllMocks();
  h.tx.notification.findFirst.mockResolvedValue({
    id: "01900000-0000-7000-8000-000000000004",
    type: NotificationType.ArtifactStatusChange,
    category: NotificationCategory.Conversation,
    source: NotificationSource.External,
    organizationId: scope.organizationId,
    recipientId: scope.userId,
    artifactId,
    artifactType: ArtifactType.Document,
    projectId: null,
    threadId: null,
    commentId: null,
    actorId: null,
    actorKind: null,
    payload: { snippet: "Imported issue title" },
    readAt: null,
    readThroughAt: null,
    archivedAt: null,
    bookmarkedAt: null,
    createdAt: new Date("2026-12-04T00:00:00Z"),
    lastActivityAt: new Date("2026-12-04T00:00:00Z"),
  });
  h.tx.artifact.findMany.mockResolvedValue([]);
  h.tx.user.findMany.mockResolvedValue([]);
  h.tx.project.findMany.mockResolvedValue([]);
});

describe("inbox rows for source-restricted artifacts", () => {
  it("withholds the title and payload of an artifact whose GitHub source access was revoked", async () => {
    const row = await notificationReadService.get(scope, "id");
    expect(h.tx.artifact.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: scope.organizationId,
          id: { in: [artifactId] },
          AND: [sourceVisibleArtifactWhere(scope.organizationId)],
        },
      })
    );
    expect(row).toMatchObject({
      noLongerAccessible: true,
      artifact: null,
      payload: null,
    });
  });
});
