import { ArtifactType } from "@repo/api/src/types/artifact";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import type { ArtifactListRowActionTarget } from "../../artifacts/components/artifact-list-row-actions";
import type { DocumentRowItem } from "../../documents/components/table/document-row";
import {
  type DocumentRowData,
  documentRowFromArtifact,
} from "../../documents/lib/artifact-row-adapter";

type RowActionProject = NonNullable<DocumentRowData["project"]>;

/**
 * The row a Project Details artifact's context menu acts on (ISS-14150 AC-1,
 * a right-click menu since ISS-14491), resolved through the shared list's row
 * menu owner. Null for an artifact the menu offers nothing for.
 */
export function projectArtifactRowActionTarget(
  artifact: DetailedArtifact | undefined,
  project: RowActionProject
): ArtifactListRowActionTarget | null {
  if (!artifact) {
    return null;
  }
  const item = projectArtifactRowItem(artifact, project);
  return item ? { item, projectId: artifact.projectId ?? project.id } : null;
}

function projectArtifactRowItem(
  artifact: DetailedArtifact,
  project: RowActionProject
): DocumentRowItem | null {
  if (artifact.type === ArtifactType.Branch) {
    return { kind: "branch", data: artifact };
  }
  if (artifact.type === ArtifactType.Session) {
    return { kind: "session", data: artifact };
  }
  const document = documentRowFromArtifact(artifact, project);
  return document ? { kind: "document", data: document } : null;
}
