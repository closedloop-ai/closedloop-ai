import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactActivityAction } from "@repo/api/src/types/artifact-activity";
import { BranchStatus } from "@repo/api/src/types/branch";
import { IssueStatus } from "@repo/api/src/types/document";
import { NotificationActorKind } from "@repo/api/src/types/notification";
import {
  ProjectArtifactBoardDropPosition,
  projectArtifactBoardMoveIntent,
} from "@repo/api/src/types/project-artifact-board-move";
import {
  ProjectArtifactPlacementGroupField,
  ProjectArtifactPlacementKind,
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import { Status } from "@repo/api/src/types/result";
import { describe, expect, it, vi } from "vitest";
import { mocks } from "@/__tests__/support/documents/project-artifact-placement-service.test-mocks";

const ownership = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ownership-notifications", () => ({
  dispatchOwnershipNotifications: ownership,
  notificationActorKindForAuth: (authMethod: string) =>
    authMethod === "api_key"
      ? NotificationActorKind.Agent
      : NotificationActorKind.User,
}));

vi.mock("@repo/database", async () => {
  const actual =
    await vi.importActual<typeof import("@repo/database")>("@repo/database");
  const { mocks: placementMocks } = await import(
    "@/__tests__/support/documents/project-artifact-placement-service.test-mocks"
  );
  return { ...actual, withDb: placementMocks.withDb };
});

import {
  ACTOR_ID,
  CREATED_AT,
  currentVersion,
  installPlacementHarness,
  ORG_ID,
  PROJECT_ID,
  request,
  SOURCE_ID,
  TARGET_ID,
  TRANSACTION_ID,
} from "@/__tests__/support/documents/project-artifact-placement-service.test-harness";
import { placeProjectArtifactsWithLanePatch } from "@/app/artifacts/project-artifact-board-placement";

installPlacementHarness();

describe("placeProjectArtifactsWithLanePatch through the placement service", () => {
  it("PRD-724 accepts the board's cross-lane drop and records a status change", async () => {
    const twoLaneRows = mocks.artifactFindMany.getMockImplementation();
    mocks.artifactFindMany.mockImplementation(async (args: unknown) => {
      const rows: Array<{ id: string; status: string }> =
        (await twoLaneRows?.(args)) ?? [];
      return rows.map((row) =>
        row.id === TARGET_ID ? { ...row, status: IssueStatus.Done } : row
      );
    });
    const version = await currentVersion();
    const intent = projectArtifactBoardMoveIntent({
      destinationProjectId: PROJECT_ID,
      laneField: ProjectArtifactPlacementGroupField.Status,
      laneId: IssueStatus.Done,
      position: ProjectArtifactBoardDropPosition.End,
      rootIds: [SOURCE_ID],
      source: ProjectArtifactPlacementSource.Pointer,
      targetLaneRootIds: [TARGET_ID],
    });
    const result = await placeProjectArtifactsWithLanePatch(
      PROJECT_ID,
      ORG_ID,
      {
        ...intent,
        expectedProjectVersions: { [PROJECT_ID]: version },
        idempotencyKey: "board-drop-1",
        kind: ProjectArtifactPlacementKind.Place,
      },
      { authMethod: "session", userId: ACTOR_ID }
    );

    expect(result.ok).toBe(true);
    expect(mocks.artifactUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: IssueStatus.Done },
        where: { id: SOURCE_ID, organizationId: ORG_ID },
      })
    );
    expect(mocks.activityCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: ArtifactActivityAction.StatusChange,
          artifactId: SOURCE_ID,
          transactionId: TRANSACTION_ID,
        }),
      })
    );
  });

  it.each([
    [
      "an invalid status",
      {
        field: ProjectArtifactPlacementGroupField.Status,
        value: "not-a-status",
      },
      Status.BadRequest,
    ],
    [
      "an unknown assignee",
      {
        field: ProjectArtifactPlacementGroupField.AssigneeId,
        value: "00000000-0000-4000-8000-000000000099",
      },
      Status.NotFound,
    ],
  ])(
    "PRD-724 refuses %s before any placement or lane write",
    async (_label, lanePatch, status) => {
      mocks.userFindFirst.mockImplementation(
        ({ where }: { where: { id: string } }) =>
          Promise.resolve(where.id === ACTOR_ID ? { id: ACTOR_ID } : null)
      );
      const version = await currentVersion();
      const result = await placeProjectArtifactsWithLanePatch(
        PROJECT_ID,
        ORG_ID,
        request({
          expectedProjectVersions: { [PROJECT_ID]: version },
          lanePatch,
        }),
        { authMethod: "session", userId: ACTOR_ID }
      );

      expect(result).toMatchObject({ ok: false, error: { status } });
      expect(
        mocks.executeRaw.mock.calls.map(([query]) =>
          JSON.stringify(query).includes("pg_advisory_xact_lock")
        )
      ).not.toContain(false);
      expect(mocks.artifactLinkCreate).not.toHaveBeenCalled();
      expect(mocks.artifactLinkCreateMany).not.toHaveBeenCalled();
      expect(mocks.artifactLinkDeleteMany).not.toHaveBeenCalled();
      expect(mocks.artifactUpdateMany).not.toHaveBeenCalled();
      expect(mocks.artifactUpdate).not.toHaveBeenCalled();
      expect(mocks.activityCreate).not.toHaveBeenCalled();
      expect(mocks.activityCreateMany).not.toHaveBeenCalled();
    }
  );
  it("ISS-12929 keeps a receipt and Undo for a lane move whose rank does not change", async () => {
    const version = await currentVersion();
    const result = await placeProjectArtifactsWithLanePatch(
      PROJECT_ID,
      ORG_ID,
      request({
        expectedProjectVersions: { [PROJECT_ID]: version },
        idempotencyKey: "board-lane-end-1",
        lanePatch: {
          field: ProjectArtifactPlacementGroupField.Status,
          value: IssueStatus.Done,
        },
        position: ProjectArtifactPlacementPosition.Root,
        sourceArtifactIds: [TARGET_ID],
        targetArtifactId: undefined,
      }),
      { authMethod: "session", userId: ACTOR_ID }
    );

    expect(result).toMatchObject({
      ok: true,
      value: { transactionId: TRANSACTION_ID, undoAvailable: true },
    });
    expect(mocks.artifactUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: IssueStatus.Done },
        where: { id: TARGET_ID, organizationId: ORG_ID },
      })
    );
  });

  it.each([
    ["a Branch root", [BRANCH_ID]],
    ["a mixed Document and Branch selection", [SOURCE_ID, BRANCH_ID]],
  ])(
    "ISS-12929 places %s on the version the placement GET reports",
    async (_label, sourceArtifactIds) => {
      withBranchRow();
      const version = await currentVersion();
      const result = await placeProjectArtifactsWithLanePatch(
        PROJECT_ID,
        ORG_ID,
        request({
          expectedProjectVersions: { [PROJECT_ID]: version },
          position: ProjectArtifactPlacementPosition.After,
          sourceArtifactIds,
          targetArtifactId: TARGET_ID,
        }),
        { authMethod: "session", userId: ACTOR_ID }
      );

      expect(result).toMatchObject({ ok: true });
    }
  );
});

const BRANCH_ID = "00000000-0000-4000-8000-00000000000b";

function withBranchRow() {
  const documentRows = mocks.artifactFindMany.getMockImplementation();
  mocks.artifactFindMany.mockImplementation(
    async (args: { where: { id?: { in: string[] }; type?: string } }) => {
      const rows: Array<{ type: string }> = (await documentRows?.(args)) ?? [];
      const branch = {
        assigneeId: null,
        createdAt: CREATED_AT,
        dueDate: null,
        id: BRANCH_ID,
        name: "Branch",
        organizationId: ORG_ID,
        priority: null,
        projectId: PROJECT_ID,
        sortOrder: 2048,
        status: BranchStatus.Open,
        subtype: null,
        tagArtifacts: [],
        type: ArtifactType.Branch,
        updatedAt: CREATED_AT,
      };
      const candidates =
        !args.where.id?.in || args.where.id.in.includes(BRANCH_ID)
          ? [...rows, branch]
          : rows;
      return args.where.type
        ? candidates.filter((row) => row.type === args.where.type)
        : candidates;
    }
  );
}

describe("board lane ownership notification wiring", () => {
  it("batches changed assignees only after commit and skips idempotency replay", async () => {
    let committed = false;
    const transaction = mocks.withDb.tx.getMockImplementation();
    mocks.withDb.tx.mockImplementation(async (...args: unknown[]) => {
      const value = await transaction?.(...args);
      committed = true;
      return value;
    });
    ownership.mockImplementation(() => expect(committed).toBe(true));
    const input = request({
      expectedProjectVersions: { [PROJECT_ID]: await currentVersion() },
      lanePatch: {
        field: ProjectArtifactPlacementGroupField.AssigneeId,
        value: ACTOR_ID,
      },
    });
    const result = await placeProjectArtifactsWithLanePatch(
      PROJECT_ID,
      ORG_ID,
      input,
      { authMethod: "session", userId: ACTOR_ID }
    );
    expect(result.ok).toBe(true);
    expect(mocks.artifactUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { assigneeId: ACTOR_ID } })
    );
    expect(ownership).toHaveBeenCalledExactlyOnceWith(ORG_ID, [
      {
        artifactId: SOURCE_ID,
        previousAssigneeId: null,
        assigneeId: ACTOR_ID,
        organizationId: ORG_ID,
        actorId: ACTOR_ID,
        actorKind: NotificationActorKind.User,
      },
    ]);
    const replay = await placeProjectArtifactsWithLanePatch(
      PROJECT_ID,
      ORG_ID,
      input,
      { authMethod: "session", userId: ACTOR_ID }
    );
    expect(replay).toMatchObject({ ok: true, value: { replayed: true } });
    expect(ownership).toHaveBeenCalledTimes(1);
  });

  it("does not notify when an assignee lane writes the existing owner", async () => {
    const result = await placeProjectArtifactsWithLanePatch(
      PROJECT_ID,
      ORG_ID,
      request({
        expectedProjectVersions: { [PROJECT_ID]: await currentVersion() },
        lanePatch: {
          field: ProjectArtifactPlacementGroupField.AssigneeId,
          value: null,
        },
      }),
      { authMethod: "session", userId: ACTOR_ID }
    );
    expect(result.ok).toBe(true);
    expect(ownership).not.toHaveBeenCalled();
  });

  it("does not notify when the receipt fails and the transaction rolls back", async () => {
    const input = request({
      expectedProjectVersions: { [PROJECT_ID]: await currentVersion() },
      lanePatch: {
        field: ProjectArtifactPlacementGroupField.AssigneeId,
        value: ACTOR_ID,
      },
    });
    await expect(
      placeProjectArtifactsWithLanePatch(
        PROJECT_ID,
        ORG_ID,
        input,
        { authMethod: "session", userId: ACTOR_ID },
        {
          recordPlaced: () => Promise.reject(new Error("receipt failed")),
        }
      )
    ).rejects.toThrow("receipt failed");
    expect(ownership).not.toHaveBeenCalled();
  });

  it("emits the reversed owner change when Undo restores the lane", async () => {
    let assigneeId: string | null = null;
    const readRows = mocks.artifactFindMany.getMockImplementation();
    mocks.artifactFindMany.mockImplementation(async (args: unknown) => {
      const rows: Array<{ id: string; assigneeId: string | null }> =
        (await readRows?.(args)) ?? [];
      return rows.map((row) =>
        row.id === TARGET_ID ? { ...row, assigneeId } : row
      );
    });
    mocks.artifactUpdate.mockImplementation(
      ({
        data,
        where,
      }: {
        data: { assigneeId?: string | null };
        where: { id: string };
      }) => {
        if (where.id === TARGET_ID && data.assigneeId !== undefined) {
          assigneeId = data.assigneeId;
        }
        return Promise.resolve({ id: where.id });
      }
    );
    const result = await placeProjectArtifactsWithLanePatch(
      PROJECT_ID,
      ORG_ID,
      request({
        expectedProjectVersions: { [PROJECT_ID]: await currentVersion() },
        sourceArtifactIds: [TARGET_ID],
        targetArtifactId: undefined,
        position: ProjectArtifactPlacementPosition.Root,
        lanePatch: {
          field: ProjectArtifactPlacementGroupField.AssigneeId,
          value: ACTOR_ID,
        },
      }),
      { authMethod: "session", userId: ACTOR_ID }
    );
    expect(result.ok).toBe(true);
    const readReceipt = mocks.activityFindFirst.getMockImplementation();
    mocks.activityFindFirst.mockImplementation(
      (args: { where: { transactionId?: string } }) =>
        args.where.transactionId ? readReceipt?.(args) : Promise.resolve(null)
    );
    mocks.activityFindMany.mockResolvedValue(
      mocks.activityCreate.mock.calls.map(([args]) => args.data)
    );
    ownership.mockClear();
    const undone = await placeProjectArtifactsWithLanePatch(
      PROJECT_ID,
      ORG_ID,
      {
        kind: ProjectArtifactPlacementKind.Undo,
        expectedProjectVersions: { [PROJECT_ID]: await currentVersion() },
        idempotencyKey: "board-owner-undo",
        source: ProjectArtifactPlacementSource.Undo,
        undoOfTransactionId: TRANSACTION_ID,
      },
      { authMethod: "session", userId: ACTOR_ID }
    );
    expect(undone.ok).toBe(true);
    expect(assigneeId).toBeNull();
    expect(ownership).toHaveBeenCalledExactlyOnceWith(ORG_ID, [
      {
        artifactId: TARGET_ID,
        previousAssigneeId: ACTOR_ID,
        assigneeId: null,
        organizationId: ORG_ID,
        actorId: ACTOR_ID,
        actorKind: NotificationActorKind.User,
      },
    ]);
  });
});
