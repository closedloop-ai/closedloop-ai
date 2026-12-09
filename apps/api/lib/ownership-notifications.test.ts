import { ArtifactSubtype } from "@repo/api/src/types/artifact";
import { IssueStatus } from "@repo/api/src/types/document";
import { NotificationActorKind } from "@repo/api/src/types/notification";
import { Result } from "@repo/api/src/types/result";
import { beforeEach, expect, it, vi } from "vitest";
import { emitBatchDocumentAssigneeSideEffects } from "@/app/documents/document-assignee-batch-side-effects";
import { emitPlacementRootFieldEffects } from "@/app/documents/project-artifact-placement-root-fields";
import { DB_FANOUT_MAX_CONCURRENCY } from "@/lib/db-fanout";
import {
  dispatchInferredOwnershipNotifications,
  notificationActorKindForAuth,
} from "./ownership-notifications";

const mocks = vi.hoisted(() => ({
  ownership: vi.fn(),
  tasks: [] as Promise<unknown>[],
}));
vi.mock("@/app/notifications/service", () => ({
  notificationService: { ownershipChangedBatch: mocks.ownership },
}));
vi.mock("@/app/search/search-index-service", () => ({
  searchIndexService: { updateAssigneeManyAfterCommit: vi.fn() },
}));
vi.mock("@vercel/functions", () => ({
  waitUntil: (task: Promise<unknown>) => mocks.tasks.push(task),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.tasks.length = 0;
  mocks.ownership.mockResolvedValue(Result.ok(undefined));
});

it("schedules each inferred transition with no fabricated actor", async () => {
  dispatchInferredOwnershipNotifications("org", [
    { artifactId: "branch", assigneeId: "owner" },
  ]);
  await Promise.all(mocks.tasks);
  expect(mocks.ownership).toHaveBeenCalledWith("org", [
    {
      organizationId: "org",
      artifactId: "branch",
      previousAssigneeId: null,
      assigneeId: "owner",
      actorId: null,
      actorKind: NotificationActorKind.External,
    },
  ]);
});
it("maps agent/API-key create apart from human self-create", () => {
  expect(notificationActorKindForAuth("api_key")).toBe(
    NotificationActorKind.Agent
  );
  expect(notificationActorKindForAuth("session")).toBe(
    NotificationActorKind.User
  );
  expect(notificationActorKindForAuth("desktop_session")).toBe(
    NotificationActorKind.User
  );
});

it.each(["assignee", "placement"] as const)(
  "dispatches one ownership service batch for a large %s batch",
  async (producer) => {
    const count = DB_FANOUT_MAX_CONCURRENCY * 3 + 1;
    const changes = Array.from({ length: count }, (_, index) => ({
      artifactId: `artifact-${index}`,
      before: null,
      name: "Artifact",
      slug: `ISS-${index}`,
      subtype: ArtifactSubtype.Feature,
    }));
    if (producer === "assignee") {
      emitBatchDocumentAssigneeSideEffects({
        organizationId: "org",
        actorUserId: "actor",
        assigneeId: "owner",
        changes,
      });
    } else {
      const before = changes.map((change) => ({
        artifactId: change.artifactId,
        assigneeId: null,
        status: IssueStatus.Backlog,
        priority: null,
        tagIds: [],
      }));
      await emitPlacementRootFieldEffects({
        organizationId: "org",
        actor: { userId: "actor", authMethod: "session" },
        transactionId: "transaction",
        before,
        after: before.map((row) => ({ ...row, assigneeId: "owner" })),
      });
    }
    expect(mocks.tasks).toHaveLength(1);
    await Promise.all(mocks.tasks);
    expect(mocks.ownership).toHaveBeenCalledOnce();
    expect(mocks.ownership.mock.calls[0][1]).toHaveLength(count);
  }
);
