"use client";

import {
  type ProjectArtifactLanePolicyReason,
  projectArtifactLanePolicyReasonLabel,
} from "@repo/api/src/types/project-artifact-lane-policy";
import { RELATED_SESSIONS_SECTION_TITLE } from "@repo/app/documents/lib/related-sessions-labels";
import {
  ArtifactBoard,
  type ArtifactBoardFeedback,
  type ArtifactBoardProps,
} from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board";
import {
  type ArtifactBoardFieldDefinition,
  ArtifactBoardFieldSlot,
  ArtifactBoardMutationState,
} from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-model";
import { genericArtifactColumns } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";

export const ProjectArtifactBoardField = {
  Collaborators: "collaborators",
  CurrentVersion: "currentVersion",
  Owner: "owner",
  Priority: "priority",
  RelatedSessions: "relatedSessions",
  Status: "status",
  Type: "type",
  Updated: "updated",
} as const;
export type ProjectArtifactBoardField =
  (typeof ProjectArtifactBoardField)[keyof typeof ProjectArtifactBoardField];

export const PROJECT_ARTIFACT_BOARD_FIELDS = [
  {
    id: ProjectArtifactBoardField.Owner,
    label: "Owner",
    slot: ArtifactBoardFieldSlot.Start,
  },
  {
    id: ProjectArtifactBoardField.Updated,
    label: "Updated",
    slot: ArtifactBoardFieldSlot.Start,
  },
  {
    id: ProjectArtifactBoardField.Priority,
    label: "Priority",
    slot: ArtifactBoardFieldSlot.End,
  },
  {
    id: ProjectArtifactBoardField.Status,
    label: "Status",
    slot: ArtifactBoardFieldSlot.Detail,
  },
  {
    id: ProjectArtifactBoardField.Collaborators,
    label: "Collaborators",
    slot: ArtifactBoardFieldSlot.Detail,
  },
  {
    id: ProjectArtifactBoardField.RelatedSessions,
    label: RELATED_SESSIONS_SECTION_TITLE,
    slot: ArtifactBoardFieldSlot.Detail,
  },
  {
    id: ProjectArtifactBoardField.CurrentVersion,
    label: projectListColumnLabel(ProjectArtifactBoardField.CurrentVersion),
    slot: ArtifactBoardFieldSlot.Detail,
  },
] as const satisfies readonly ArtifactBoardFieldDefinition[];

export type ProjectArtifactBoardProps = Omit<
  ArtifactBoardProps,
  "fields" | "primaryGroupFieldId" | "secondaryGroupFieldId"
> & {
  groupBy: ProjectArtifactBoardField | null;
  secondaryGroupBy?: ProjectArtifactBoardField | null;
};

export function ProjectArtifactBoard({
  groupBy,
  secondaryGroupBy = null,
  ...boardProps
}: Readonly<ProjectArtifactBoardProps>) {
  return (
    <ArtifactBoard
      {...boardProps}
      fields={PROJECT_ARTIFACT_BOARD_FIELDS}
      primaryGroupFieldId={groupBy ?? ""}
      secondaryGroupFieldId={secondaryGroupBy}
    />
  );
}

export function projectArtifactBoardPolicyFeedback(
  reason: ProjectArtifactLanePolicyReason
): ArtifactBoardFeedback {
  return {
    content: projectArtifactLanePolicyReasonLabel(reason),
    state: ArtifactBoardMutationState.Error,
  };
}

function projectListColumnLabel(id: string): string {
  const column = genericArtifactColumns.find(
    (definition) => definition.id === id
  );
  if (!column) {
    throw new Error(`Project list column ${id} is not declared`);
  }
  return column.label;
}
