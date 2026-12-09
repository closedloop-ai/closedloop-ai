import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import {
  ARTIFACT_STATUS_ROOT,
  UNKNOWN_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import { BranchStatus } from "@repo/api/src/types/branch";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import {
  PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
} from "@repo/api/src/types/project-artifact-board-move";
import {
  PROJECT_ARTIFACT_LANE_POLICY_VERSION,
  type ProjectArtifactLanePolicy,
  ProjectArtifactLanePolicyReason,
} from "@repo/api/src/types/project-artifact-lane-policy";
import {
  ProjectArtifactPlacementGroupField,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import type {
  DetailedArtifact,
  ProjectTreeDetailsResponse,
} from "@repo/api/src/types/project-tree";
import {
  LEGACY_WAITING_WIRE_STATUS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import {
  ArtifactBoardDropPosition,
  type ArtifactBoardItem,
} from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-model";
import { GenericArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { DocumentColumn } from "@repo/app/shared/hooks/use-column-visibility";
import { PRIORITY_OPTIONS_HIGHEST_FIRST } from "@repo/app/shared/lib/priority-constants";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { priorityLabel } from "@repo/design-system/lib/priority-order";
import { describe, expect, it } from "vitest";
import { ARTIFACT_GROUP_NO_VALUE } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { ProjectArtifactBoardField } from "../project-artifact-board";
import {
  boardMoveRequest,
  boardRenderedProjectVersions,
  orderProjectBoardLanes,
  projectBoardDropTargetLabeler,
  projectBoardGroupField,
  projectBoardItems,
  projectBoardLanePolicyResult,
  projectBoardLanes,
  projectBoardSharedStatusItems,
  projectBoardSharedStatusLanes,
  projectBoardSharedStatusRootFromRaw,
  projectBoardSharedStatusTargets,
  projectBoardTypeLabel,
  projectBoardVisibleFields,
} from "../project-artifact-board-model";

const at = new Date("2026-10-19T00:00:00.000Z");

function art(
  id: string,
  overrides: Partial<DetailedArtifact> = {}
): DetailedArtifact {
  return {
    assignee: null,
    assigneeId: null,
    createdAt: at,
    createdById: null,
    dueDate: null,
    externalUrl: null,
    id,
    name: `Title ${id}`,
    organizationId: "org",
    priority: null,
    projectId: "p1",
    slug: null,
    sortOrder: 0,
    status: IssueStatus.Todo,
    subtype: ArtifactSubtype.Feature,
    type: ArtifactType.Document,
    updatedAt: at,
    ...overrides,
  };
}

function treeOf(
  roots: readonly DetailedArtifact[]
): ProjectTreeDetailsResponse {
  return {
    externalParents: [],
    nodes: roots.map((root) => ({ children: [], root })),
  };
}

function boardItem(
  id: string,
  laneId: string,
  rootId: string = id
): ArtifactBoardItem {
  return {
    fieldValues: {},
    id,
    laneId,
    parentId: null,
    rootId,
    slug: "",
    title: `Title ${id}`,
    typeLabel: "Issue",
  };
}

describe("projectBoardVisibleFields", () => {
  it("ignores columns with no card field", () => {
    expect(
      projectBoardVisibleFields([
        DocumentColumn.Priority,
        DocumentColumn.DueDate,
      ])
    ).toEqual([
      ProjectArtifactBoardField.Status,
      ProjectArtifactBoardField.Priority,
    ]);
  });
});

describe("projectBoardItems", () => {
  it("defaults a missing slug, priority lane, and owner", () => {
    const [item] = projectBoardItems(treeOf([art("a")]), GroupByMode.Priority);
    expect(item?.slug).toBe("");
    expect(item?.laneId).toBe(PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID);
    expect(item?.fieldValues.owner).toBe(UNASSIGNED_ASSIGNEE_LABEL);
    expect(item?.fieldValues.tags).toEqual([]);
  });

  it("uses the assignee for owner and lane, and a raw unknown status label", () => {
    const [item] = projectBoardItems(
      treeOf([
        art("a", {
          assigneeId: "u1",
          assignee: {
            id: "u1",
            email: "ada@example.com",
            firstName: "Ada",
            lastName: "Lovelace",
            avatarUrl: null,
          },
          status: "mystery",
        }),
      ]),
      GroupByMode.Assignee
    );
    expect(item?.laneId).toBe("u1");
    expect(item?.fieldValues.owner).toBe("Ada Lovelace");
    expect(item?.fieldValues.status).toBe("mystery");
  });

  it("lanes an unassigned root into the Unassigned lane when grouped by owner", () => {
    const [item] = projectBoardItems(treeOf([art("a")]), GroupByMode.Assignee);
    expect(item?.laneId).toBe(PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID);
  });

  it("lanes every root together when ungrouped", () => {
    const [item] = projectBoardItems(treeOf([art("a")]), GroupByMode.None);
    expect(item?.laneId).toBe("all");
  });
});

describe("projectBoardLanes", () => {
  it("labels priority lanes, including the no-priority lane", () => {
    const items = projectBoardItems(
      treeOf([art("a", { priority: Priority.High }), art("b")]),
      GroupByMode.Priority
    );
    const lanes = projectBoardLanes(items, GroupByMode.Priority);
    expect(lanes.map((lane) => lane.id)).toEqual([
      ...PRIORITY_OPTIONS_HIGHEST_FIRST,
      PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
    ]);
    expect(lanes.find((lane) => lane.id === Priority.High)).toMatchObject({
      label: priorityLabel(Priority.High),
      rootIds: ["a"],
    });
    expect(
      lanes.find(
        (lane) => lane.id === PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID
      )
    ).toMatchObject({ label: ARTIFACT_GROUP_NO_VALUE, rootIds: ["b"] });
  });

  it("PR #9898 review: an owner lane the server counts has its column before any of its cards load", () => {
    const items: ArtifactBoardItem[] = [
      { ...boardItem("a", "u1"), fieldValues: { owner: "Ada" } },
    ];
    expect(
      projectBoardLanes(items, GroupByMode.Assignee, {
        laneIds: ["u1", "u2", "u3"],
        ownerLabel: (ownerId) => (ownerId === "u2" ? "Bob" : undefined),
      })
    ).toEqual([
      { id: "u1", label: "Ada", rootIds: ["a"] },
      { id: "u2", label: "Bob", rootIds: [] },
      { id: "u3", label: "Unknown user", rootIds: [] },
      {
        id: PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
        label: UNASSIGNED_ASSIGNEE_LABEL,
        rootIds: [],
      },
    ]);
  });

  it("PR #9898 review: a status lane the server counts has its column before any of its cards load", () => {
    const lanes = projectBoardLanes([], GroupByMode.Status, {
      laneIds: [BranchStatus.Merged],
    });
    expect(lanes.at(-1)).toMatchObject({
      id: BranchStatus.Merged,
      rootIds: [],
    });
  });

  it("labels assignee lanes by owner name and always adds Unassigned", () => {
    const items: ArtifactBoardItem[] = [
      { ...boardItem("a", "u1"), fieldValues: { owner: "Ada" } },
    ];
    expect(projectBoardLanes(items, GroupByMode.Assignee)).toEqual([
      { id: "u1", label: "Ada", rootIds: ["a"] },
      {
        id: PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
        label: UNASSIGNED_ASSIGNEE_LABEL,
        rootIds: [],
      },
    ]);
  });

  it("uses one All Artifacts lane when ungrouped", () => {
    expect(
      projectBoardLanes([boardItem("a", "all")], GroupByMode.None)
    ).toEqual([{ id: "all", label: "All Artifacts", rootIds: ["a"] }]);
  });

  it("falls back to the raw id for an unknown status lane", () => {
    const lanes = projectBoardLanes(
      [boardItem("a", "mystery")],
      GroupByMode.Status
    );
    expect(lanes.at(-1)).toEqual({
      id: "mystery",
      label: "mystery",
      rootIds: ["a"],
    });
  });
});

describe("projectBoardSharedStatusLanes", () => {
  it("orders unranked roots after ranked ones", () => {
    const items = [
      boardItem("w", ARTIFACT_STATUS_ROOT.Todo),
      boardItem("x", ARTIFACT_STATUS_ROOT.Todo),
      boardItem("y", ARTIFACT_STATUS_ROOT.Todo),
      boardItem("child", ARTIFACT_STATUS_ROOT.Todo, "y"),
    ];
    const todo = projectBoardSharedStatusLanes(items, ["y"]).find(
      (lane) => lane.id === ARTIFACT_STATUS_ROOT.Todo
    );
    expect(todo?.rootIds).toEqual(["y", "w", "x"]);
  });
});

describe("projectBoardSharedStatusTargets", () => {
  it("returns null for a non-document or missing root", () => {
    const tree = treeOf([
      art("s", { type: ArtifactType.Session, subtype: null }),
    ]);
    expect(
      projectBoardSharedStatusTargets(tree, ["s"], ARTIFACT_STATUS_ROOT.Done)
    ).toBeNull();
    expect(
      projectBoardSharedStatusTargets(tree, ["gone"], ARTIFACT_STATUS_ROOT.Done)
    ).toBeNull();
  });

  it("returns null for an empty selection", () => {
    expect(
      projectBoardSharedStatusTargets(treeOf([]), [], ARTIFACT_STATUS_ROOT.Done)
    ).toBeNull();
  });

  it("keeps the current raw status when the root already sits in the target lane", () => {
    const tree = treeOf([art("a", { status: IssueStatus.Todo })]);
    expect(
      projectBoardSharedStatusTargets(tree, ["a"], ARTIFACT_STATUS_ROOT.Todo)
    ).toEqual({ a: IssueStatus.Todo });
  });
});

describe("projectBoardSharedStatusRootFromRaw", () => {
  it.each([
    [DocumentStatus.Approved, ARTIFACT_STATUS_ROOT.Done],
    [IssueStatus.Todo, ARTIFACT_STATUS_ROOT.Todo],
    [SESSION_STATUS.ACTIVE, ARTIFACT_STATUS_ROOT.InProgress],
    [LEGACY_WAITING_WIRE_STATUS, ARTIFACT_STATUS_ROOT.InProgress],
    [BranchStatus.Merged, ARTIFACT_STATUS_ROOT.Done],
  ])("folds %s to %s", (raw, root) => {
    expect(projectBoardSharedStatusRootFromRaw(raw)).toBe(root);
  });

  it("folds an unknown raw value through the pull-request vocabulary", () => {
    expect(projectBoardSharedStatusRootFromRaw("zzz")).toBe(
      UNKNOWN_ARTIFACT_STATUS.root
    );
  });
});

describe("projectBoardSharedStatusItems", () => {
  it("lanes session and branch roots by their own vocabularies", () => {
    const items = projectBoardSharedStatusItems(
      treeOf([
        art("s", {
          type: ArtifactType.Session,
          subtype: null,
          status: SESSION_STATUS.ACTIVE,
        }),
        art("b", {
          type: ArtifactType.Branch,
          subtype: null,
          status: BranchStatus.Merged,
        }),
      ])
    );
    expect(items.map((item) => item.laneId)).toEqual([
      ARTIFACT_STATUS_ROOT.InProgress,
      ARTIFACT_STATUS_ROOT.Done,
    ]);
  });
});

describe("orderProjectBoardLanes", () => {
  it("puts ranked lanes first and keeps unranked lanes in input order", () => {
    const lanes = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
    expect(orderProjectBoardLanes(lanes, ["c"]).map((lane) => lane.id)).toEqual(
      ["c", "a", "b", "d"]
    );
  });
});

describe("projectBoardGroupField and boardMoveRequest", () => {
  it.each([
    [GroupByMode.Status, ProjectArtifactBoardField.Status],
    [GroupByMode.Priority, ProjectArtifactBoardField.Priority],
    [GroupByMode.Assignee, ProjectArtifactBoardField.Owner],
    [GroupByMode.None, null],
  ])("maps %s to its card field", (groupBy, field) => {
    expect(projectBoardGroupField(groupBy)).toBe(field);
  });

  it.each([
    [GroupByMode.Priority, ProjectArtifactPlacementGroupField.Priority],
    [GroupByMode.Assignee, ProjectArtifactPlacementGroupField.AssigneeId],
    [GroupByMode.None, undefined],
  ])("carries the %s lane field on the move intent", (groupBy, field) => {
    const intent = boardMoveRequest({
      groupBy,
      move: {
        rootIds: ["a"],
        sourceLaneId: "source-lane",
        target: { laneId: "lane", position: ArtifactBoardDropPosition.End },
      },
      projectId: "p1",
      source: ProjectArtifactPlacementSource.Pointer,
      targetLaneRootIds: [],
    });
    expect(intent.lanePatch?.field).toBe(field);
  });
});

describe("boardRenderedProjectVersions", () => {
  it("fences only when a version is known", () => {
    expect(boardRenderedProjectVersions("p1", "v1")).toEqual({ p1: "v1" });
    expect(boardRenderedProjectVersions("p1", undefined)).toBeUndefined();
  });
});

describe("projectBoardLanePolicyResult", () => {
  const items = [
    boardItem("a", "todo"),
    boardItem("a2", "todo"),
    boardItem("child", "todo", "a"),
    boardItem("d1", "done"),
    boardItem("d1-child", "done", "d1"),
  ];

  function wipPolicy(doneLimit: number): ProjectArtifactLanePolicy {
    return {
      field: ProjectArtifactPlacementGroupField.Status,
      revision: "r1",
      version: PROJECT_ARTIFACT_LANE_POLICY_VERSION,
      wipLimitByLane: { done: doneLimit },
    };
  }

  it("counts only destination roots and skips unknown roots against the WIP limit", () => {
    const result = projectBoardLanePolicyResult({
      items,
      policy: wipPolicy(2),
      rootIds: ["a", "missing"],
      targetLaneId: "done",
    });
    expect(result).toEqual({ allowed: true });
  });

  it("refuses the same move once the destination roots reach the limit", () => {
    const result = projectBoardLanePolicyResult({
      items,
      policy: wipPolicy(1),
      rootIds: ["a", "missing"],
      targetLaneId: "done",
    });
    expect(result).toEqual({
      allowed: false,
      reason: ProjectArtifactLanePolicyReason.WipLimitReached,
    });
  });
});

describe("projectBoardDropTargetLabeler", () => {
  it("falls back to the bare position when no label or title resolves", () => {
    const label = projectBoardDropTargetLabeler([], []);
    expect(
      label({ laneId: "x", position: ArtifactBoardDropPosition.End })
    ).toBe(ArtifactBoardDropPosition.End);
    expect(
      label({ laneId: "x", position: ArtifactBoardDropPosition.Before })
    ).toBe(ArtifactBoardDropPosition.Before);
  });
});

describe("projectBoardTypeLabel", () => {
  it.each([
    [
      { type: ArtifactType.Document, subtype: null },
      GenericArtifactKind.Document,
    ],
    [{ type: ArtifactType.Session, subtype: null }, "Session"],
    [{ type: ArtifactType.Branch, subtype: null }, "Pull Request"],
    [
      { type: ArtifactType.Deployment, subtype: null },
      GenericArtifactKind.Deployment,
    ],
  ])("labels %o", (overrides, label) => {
    expect(projectBoardTypeLabel(art("a", overrides))).toBe(label);
  });
});
