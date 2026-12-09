import { describe, expect, it } from "vitest";
import { Priority } from "../common";
import { IssueStatus } from "../document";
import {
  PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
  ProjectArtifactBoardDropPosition,
  type ProjectArtifactBoardMoveInput,
  projectArtifactBoardMoveIntent,
} from "../project-artifact-board-move";
import {
  ProjectArtifactPlacementGroupField,
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "../project-artifact-placement";

function input(
  overrides: Partial<ProjectArtifactBoardMoveInput> = {}
): ProjectArtifactBoardMoveInput {
  return {
    destinationProjectId: "p1",
    laneField: null,
    laneId: "lane",
    position: ProjectArtifactBoardDropPosition.End,
    rootIds: ["m"],
    source: ProjectArtifactPlacementSource.Pointer,
    targetLaneRootIds: ["a", "m", "b"],
    ...overrides,
  };
}

const { After, Before, Root } = ProjectArtifactPlacementPosition;

describe("projectArtifactBoardMoveIntent placement", () => {
  it("copies rootIds and source", () => {
    const rootIds = ["m"];
    const intent = projectArtifactBoardMoveIntent(input({ rootIds }));
    expect(intent.sourceArtifactIds).toEqual(["m"]);
    expect(intent.sourceArtifactIds).not.toBe(rootIds);
    expect(intent.source).toBe(ProjectArtifactPlacementSource.Pointer);
    expect(intent.destinationProjectId).toBe("p1");
  });

  it("End goes after the last non-moving root", () => {
    expect(projectArtifactBoardMoveIntent(input())).toMatchObject({
      position: After,
      targetArtifactId: "b",
    });
  });

  it("End in a lane of only moving roots goes to Root", () => {
    const intent = projectArtifactBoardMoveIntent(
      input({ targetLaneRootIds: ["m"] })
    );
    expect(intent.position).toBe(Root);
    expect("targetArtifactId" in intent).toBe(false);
  });

  it("Before a non-moving reference targets that reference", () => {
    expect(
      projectArtifactBoardMoveIntent(
        input({
          position: ProjectArtifactBoardDropPosition.Before,
          referenceRootId: "b",
        })
      )
    ).toMatchObject({ position: Before, targetArtifactId: "b" });
  });

  it("Before a moving reference targets the next non-moving root", () => {
    expect(
      projectArtifactBoardMoveIntent(
        input({
          position: ProjectArtifactBoardDropPosition.Before,
          referenceRootId: "m",
        })
      )
    ).toMatchObject({ position: Before, targetArtifactId: "b" });
  });

  it("Before a moving last reference falls back to after the last other root", () => {
    expect(
      projectArtifactBoardMoveIntent(
        input({
          position: ProjectArtifactBoardDropPosition.Before,
          referenceRootId: "m",
          targetLaneRootIds: ["a", "m"],
        })
      )
    ).toMatchObject({ position: After, targetArtifactId: "a" });
  });

  it("Before a reference not in the lane passes it through", () => {
    expect(
      projectArtifactBoardMoveIntent(
        input({
          position: ProjectArtifactBoardDropPosition.Before,
          referenceRootId: "zz",
        })
      )
    ).toMatchObject({ position: Before, targetArtifactId: "zz" });
  });

  it("Before with no reference passes undefined target", () => {
    const intent = projectArtifactBoardMoveIntent(
      input({ position: ProjectArtifactBoardDropPosition.Before })
    );
    expect(intent).toMatchObject({ position: Before });
    expect(intent.targetArtifactId).toBeUndefined();
  });

  it("After a non-moving reference targets that reference", () => {
    expect(
      projectArtifactBoardMoveIntent(
        input({
          position: ProjectArtifactBoardDropPosition.After,
          referenceRootId: "a",
        })
      )
    ).toMatchObject({ position: After, targetArtifactId: "a" });
  });

  it("After a moving reference targets the previous non-moving root", () => {
    expect(
      projectArtifactBoardMoveIntent(
        input({
          position: ProjectArtifactBoardDropPosition.After,
          referenceRootId: "m",
          targetLaneRootIds: ["a", "x", "m", "b"],
          rootIds: ["m", "x"],
        })
      )
    ).toMatchObject({ position: After, targetArtifactId: "a" });
  });

  it("After a moving first reference goes before the first other root", () => {
    expect(
      projectArtifactBoardMoveIntent(
        input({
          position: ProjectArtifactBoardDropPosition.After,
          referenceRootId: "m",
          targetLaneRootIds: ["m", "b", "c"],
        })
      )
    ).toMatchObject({ position: Before, targetArtifactId: "b" });
  });

  it("After a moving reference alone in the lane goes to Root", () => {
    const intent = projectArtifactBoardMoveIntent(
      input({
        position: ProjectArtifactBoardDropPosition.After,
        referenceRootId: "m",
        targetLaneRootIds: ["m"],
      })
    );
    expect(intent.position).toBe(Root);
  });
});

describe("projectArtifactBoardMoveIntent lane patch", () => {
  it("omits the patch when lanes are not a field", () => {
    expect(projectArtifactBoardMoveIntent(input()).lanePatch).toBeUndefined();
  });

  it("status lane carries the lane id and revision", () => {
    expect(
      projectArtifactBoardMoveIntent(
        input({
          laneField: ProjectArtifactPlacementGroupField.Status,
          laneId: IssueStatus.Done,
          expectedPolicyRevision: "rev1",
        })
      ).lanePatch
    ).toEqual({
      expectedPolicyRevision: "rev1",
      field: ProjectArtifactPlacementGroupField.Status,
      value: "DONE",
    });
  });

  it("empty revision is omitted", () => {
    expect(
      projectArtifactBoardMoveIntent(
        input({
          laneField: ProjectArtifactPlacementGroupField.Status,
          laneId: "DONE",
          expectedPolicyRevision: "",
        })
      ).lanePatch
    ).toEqual({
      field: ProjectArtifactPlacementGroupField.Status,
      value: "DONE",
    });
  });

  it.each([
    [
      ProjectArtifactPlacementGroupField.Priority,
      PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
      null,
    ],
    [ProjectArtifactPlacementGroupField.Priority, Priority.High, Priority.High],
    [
      ProjectArtifactPlacementGroupField.AssigneeId,
      PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
      null,
    ],
    [ProjectArtifactPlacementGroupField.AssigneeId, "u1", "u1"],
    [
      ProjectArtifactPlacementGroupField.AssigneeId,
      PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
      PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
    ],
  ])("%s lane %s -> %s", (laneField, laneId, value) => {
    expect(
      projectArtifactBoardMoveIntent(input({ laneField, laneId })).lanePatch
    ).toEqual({ field: laneField, value });
  });
});

describe("projectArtifactBoardMoveIntent edge cases", () => {
  it("pins the lane sentinel ids", () => {
    expect(PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID).toBe("none");
    expect(PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID).toBe("unassigned");
  });

  it("a status lane named like the no-priority sentinel keeps its value", () => {
    expect(
      projectArtifactBoardMoveIntent(
        input({
          laneField: ProjectArtifactPlacementGroupField.Status,
          laneId: PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
        })
      ).lanePatch
    ).toEqual({
      field: ProjectArtifactPlacementGroupField.Status,
      value: PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
    });
  });

  it("After a moving reference picks the NEAREST previous root", () => {
    expect(
      projectArtifactBoardMoveIntent(
        input({
          position: ProjectArtifactBoardDropPosition.After,
          referenceRootId: "m",
          targetLaneRootIds: ["a", "c", "m"],
        })
      )
    ).toMatchObject({ position: After, targetArtifactId: "c" });
  });

  it("no reference never counts as moving, even with an empty-id root", () => {
    const intent = projectArtifactBoardMoveIntent(
      input({
        position: ProjectArtifactBoardDropPosition.Before,
        rootIds: [],
        targetLaneRootIds: ["", "b"],
      })
    );
    expect(intent.position).toBe(Before);
    expect(intent.targetArtifactId).toBeUndefined();
  });
});
