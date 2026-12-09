"use client";

import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import { LIST_PAGE_EMPTY_GROUP_KEY } from "@repo/api/src/types/list-page-contract";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import { ProjectArtifactBoardGroup } from "@repo/api/src/types/project-artifact-board-page";
import {
  PROJECT_ARTIFACT_BOARD_VIEW_VERSION,
  ProjectArtifactBoardLayout,
  type ProjectArtifactBoardView,
} from "@repo/api/src/types/project-artifact-board-view";
import { useMemo } from "react";
import { documentCustomFieldIdFromColumnId } from "../../documents/components/documents-prototype-custom-fields";
import type { RowEditHandlers } from "../../documents/components/table/row-edit-context";
import { GroupByMode } from "../../documents/lib/group-by";
import { ARTIFACT_GROUP_NO_VALUE } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import {
  type ProjectBoardListToolbar,
  useProjectBoardListFilters,
} from "../lib/project-artifact-board-list-filters";
import { projectBoardFieldsFromListColumns } from "./project-artifact-board-model";
import { ProjectArtifactBoardSurface } from "./project-artifact-board-surface";

export function ProjectArtifactListBoard({
  customFields = [],
  editHandlers,
  groupBy,
  project,
  teamId,
  toolbar,
  visibleColumnIds,
}: Readonly<{
  customFields?: readonly CustomFieldWithOptions[];
  editHandlers: RowEditHandlers;
  groupBy: string;
  project: ProjectWithDetails;
  teamId: string;
  toolbar: ProjectBoardListToolbar;
  visibleColumnIds: ReadonlySet<string>;
}>) {
  const listFilters = useProjectBoardListFilters(toolbar);
  const boardGroup = projectArtifactListBoardGroupBy(groupBy);
  const boardView = useMemo(
    () => projectArtifactListBoardView(visibleColumnIds),
    [visibleColumnIds]
  );
  return (
    <ProjectArtifactBoardSurface
      boardView={boardView}
      editHandlers={editHandlers}
      groupBy={boardGroup.groupBy}
      {...(boardGroup.groupFieldId
        ? {
            customFieldGroup: {
              fieldId: boardGroup.groupFieldId,
              laneLabel: customFieldLaneLabeller(
                customFields.find(
                  (field) => field.id === boardGroup.groupFieldId
                )
              ),
            },
          }
        : {})}
      listFilters={listFilters}
      project={project}
      projectId={project.id}
      teamId={teamId}
    />
  );
}

function projectArtifactListBoardView(
  visibleColumnIds: ReadonlySet<string>
): ProjectArtifactBoardView {
  return {
    arrangement: {
      cardFieldIds: projectBoardFieldsFromListColumns(visibleColumnIds),
      collapsedLaneIds: [],
      laneField: ProjectArtifactBoardGroup.Status,
      laneOrder: [],
      layout: ProjectArtifactBoardLayout.Board,
      manualOrder: true,
    },
    version: PROJECT_ARTIFACT_BOARD_VIEW_VERSION,
  };
}

export function projectArtifactListBoardGroupBy(groupBy: string): {
  groupBy: GroupByMode;
  groupFieldId?: string;
} {
  const groupFieldId = documentCustomFieldIdFromColumnId(groupBy);
  if (groupFieldId) {
    return { groupBy: GroupByMode.Status, groupFieldId };
  }
  switch (groupBy) {
    case "priority":
      return { groupBy: GroupByMode.Priority };
    case "owner":
      return { groupBy: GroupByMode.Assignee };
    default:
      return { groupBy: GroupByMode.Status };
  }
}

export function customFieldLaneLabeller(
  field:
    | {
        enumOptions: readonly Pick<
          CustomFieldWithOptions["enumOptions"][number],
          "id" | "name"
        >[];
      }
    | undefined
) {
  return (laneId: string, serverLabel: string) => {
    if (laneId === LIST_PAGE_EMPTY_GROUP_KEY) {
      return ARTIFACT_GROUP_NO_VALUE;
    }
    return (
      field?.enumOptions.find((option) => option.id === laneId)?.name ??
      serverLabel
    );
  };
}
