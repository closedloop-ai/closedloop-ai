import { ColumnFieldKind } from "@repo/design-system/lib/column-registry";
import {
  type ArtifactListColumnExtension,
  columnWidthBounds,
} from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { PROJECT_LIST_PARENT_COLUMN_ID } from "../lib/project-artifact-board-list-filters";
import { projectArtifactParents } from "../lib/project-artifact-list-helpers";
import type { ProjectArtifactReadModel } from "../lib/project-artifact-read-model";
import { ProjectArtifactParents } from "./project-artifact-title";

/** Use the same canonical and external parent links for filtering and display. */
export function projectArtifactParentColumn(
  model: ProjectArtifactReadModel
): ArtifactListColumnExtension {
  return {
    id: PROJECT_LIST_PARENT_COLUMN_ID,
    label: "Parent",
    kind: ColumnFieldKind.Reference,
    width: columnWidthBounds(220),
    filterable: true,
    sortable: true,
    filterValues: (row) =>
      projectArtifactParents(model, row.id).map((parent) => parent.id),
    valueLabel: (id) =>
      model.artifactsById.get(id)?.name ??
      [...model.parentContextByArtifactId.values()]
        .flat()
        .find((link) => link.parent.id === id)?.parent.name ??
      id,
    sortValue: (row) =>
      projectArtifactParents(model, row.id)
        .map((parent) => parent.name)
        .join(", "),
    renderCell: (row) => (
      <ProjectArtifactParents parents={projectArtifactParents(model, row.id)} />
    ),
  };
}
