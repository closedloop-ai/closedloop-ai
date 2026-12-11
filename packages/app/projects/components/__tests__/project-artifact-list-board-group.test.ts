import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import { Priority } from "@repo/api/src/types/common";
import { IssueStatus } from "@repo/api/src/types/document";
import { LIST_PAGE_EMPTY_GROUP_KEY } from "@repo/api/src/types/list-page-contract";
import {
  PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
} from "@repo/api/src/types/project-artifact-board-move";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import { describe, expect, it } from "vitest";
import { documentCustomFieldColumnId } from "../../../documents/components/documents-prototype-custom-fields";
import { GroupByMode } from "../../../documents/lib/group-by";
import { ARTIFACT_GROUP_NO_VALUE } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import {
  projectBoardItems,
  projectBoardLanes,
} from "../project-artifact-board-model";
import {
  customFieldLaneLabeller,
  projectArtifactListBoardGroupBy,
} from "../project-artifact-list-board";

const FIELD_ID = "00000000-0000-4000-8000-000000000071";
const OPTION_ID = "00000000-0000-4000-8000-000000000081";

describe("AC-5: Project Details board columns follow the Group control (ISS-14150)", () => {
  it("AC-5: Status, Priority and Owner groups become the board's lanes", () => {
    expect(projectArtifactListBoardGroupBy("status")).toEqual({
      groupBy: GroupByMode.Status,
    });
    expect(projectArtifactListBoardGroupBy("priority")).toEqual({
      groupBy: GroupByMode.Priority,
    });
    expect(projectArtifactListBoardGroupBy("owner")).toEqual({
      groupBy: GroupByMode.Assignee,
    });
  });

  it("AC-5: no group keeps Status, the board's default", () => {
    expect(projectArtifactListBoardGroupBy("none")).toEqual({
      groupBy: GroupByMode.Status,
    });
  });

  it("AC-5: a custom-field group lanes through the board read's groupFieldId", () => {
    expect(
      projectArtifactListBoardGroupBy(documentCustomFieldColumnId(FIELD_ID))
    ).toEqual({ groupBy: GroupByMode.Status, groupFieldId: FIELD_ID });
  });

  it("AC-5: custom-field lanes are named as the list groups them", () => {
    const label = customFieldLaneLabeller({
      enumOptions: [{ id: OPTION_ID, name: "Alpha" }],
    });
    expect(label(LIST_PAGE_EMPTY_GROUP_KEY, LIST_PAGE_EMPTY_GROUP_KEY)).toBe(
      ARTIFACT_GROUP_NO_VALUE
    );
    expect(label(OPTION_ID, OPTION_ID)).toBe("Alpha");
    expect(label("target-id", "ISS-7")).toBe("ISS-7");
  });
});

describe("AC-5 (ISS-14150): board lane names match the Issues board's group names", () => {
  const now = new Date("2026-11-14T12:00:00Z");
  function root(
    id: string,
    priority: DetailedArtifact["priority"],
    assignee: DetailedArtifact["assignee"]
  ): DetailedArtifact {
    return {
      id,
      organizationId: "org",
      projectId: "p1",
      type: ArtifactType.Document,
      subtype: ArtifactSubtype.Feature,
      name: id,
      slug: id,
      status: IssueStatus.Todo,
      priority,
      assigneeId: assignee?.id ?? null,
      assignee,
      dueDate: null,
      externalUrl: null,
      sortOrder: 0,
      createdById: "u1",
      createdAt: now,
      updatedAt: now,
    };
  }
  const tree = {
    externalParents: [],
    nodes: [
      { root: root("ISS-1", Priority.High, null), children: [] },
      { root: root("ISS-2", null, null), children: [] },
    ],
  };

  it("AC-5: the empty Priority lane is 'No value', as the Issues board names it", () => {
    const lanes = projectBoardLanes(
      projectBoardItems(tree, GroupByMode.Priority),
      GroupByMode.Priority
    );
    const labelOf = (id: string) => lanes.find((lane) => lane.id === id)?.label;
    expect(labelOf(Priority.High)).toBe("High");
    expect(labelOf(PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID)).toBe(
      ARTIFACT_GROUP_NO_VALUE
    );
    expect(ARTIFACT_GROUP_NO_VALUE).toBe("No value");
  });

  it("AC-5: the empty Owner lane is 'Unassigned', as the Issues board names it", () => {
    const lanes = projectBoardLanes(
      projectBoardItems(tree, GroupByMode.Assignee),
      GroupByMode.Assignee
    );
    expect(
      lanes.find(
        (lane) => lane.id === PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID
      )?.label
    ).toBe("Unassigned");
  });
});
