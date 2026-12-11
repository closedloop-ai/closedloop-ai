"use client";

import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import {
  DocumentCellFrame,
  DocumentCellFrameContext,
} from "@repo/app/documents/components/table/cells/cell-frame";
import { DueDateCell } from "@repo/app/documents/components/table/cells/edit-cells";
import {
  RowEditContext,
  type RowEditHandlers,
} from "@repo/app/documents/components/table/row-edit-context";
import { documentRowFromArtifact } from "@repo/app/documents/lib/artifact-row-adapter";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import type { ArtifactListColumnExtension } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { PROJECT_DUE_DATE_COLUMN } from "../lib/project-artifact-due-date-column";
import type { ProjectArtifactReadModel } from "../lib/project-artifact-read-model";

export function projectArtifactDueDateColumn(
  model: ProjectArtifactReadModel
): ArtifactListColumnExtension {
  return {
    ...PROJECT_DUE_DATE_COLUMN,
    renderCell: (row) => (
      <ProjectArtifactDueDateCell
        artifact={model.artifactsById.get(row.id)}
        editHandlers={{}}
      />
    ),
  };
}

export function ProjectArtifactDueDateCell({
  artifact,
  editHandlers,
}: {
  artifact: DetailedArtifact | undefined;
  editHandlers: RowEditHandlers;
}) {
  const document = artifact ? documentRowFromArtifact(artifact, null) : null;
  if (!document) {
    return <GridEmptyValue className="px-1.5" />;
  }
  return (
    <DocumentCellFrameContext.Provider value={DocumentCellFrame.Host}>
      <RowEditContext.Provider value={editHandlers}>
        <DueDateCell item={{ kind: "document", data: document }} />
      </RowEditContext.Provider>
    </DocumentCellFrameContext.Provider>
  );
}
