import {
  ArtifactBulkAction,
  ArtifactBulkKind,
} from "@repo/api/src/types/artifact-bulk-action";
import type { Project } from "@repo/api/src/types/project";
import type { ArtifactBulkRow } from "@repo/app/shared/bulk-actions/registry";

export function projectBulkRow(
  project: {
    id: string;
    name: string;
  } & Partial<Pick<Project, "status" | "priority" | "assigneeId">>
): ArtifactBulkRow {
  return {
    id: project.id,
    kind: ArtifactBulkKind.Project,
    label: project.name,
    prior: {
      ...(project.status === undefined
        ? {}
        : {
            [ArtifactBulkAction.ChangeStatus]: project.status,
          }),
      ...(project.priority === undefined
        ? {}
        : {
            [ArtifactBulkAction.ChangePriority]: project.priority,
          }),
      ...(project.assigneeId === undefined
        ? {}
        : {
            [ArtifactBulkAction.ChangeOwner]: project.assigneeId,
          }),
    },
  };
}
