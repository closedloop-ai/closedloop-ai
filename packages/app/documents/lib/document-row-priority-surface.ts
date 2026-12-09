import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  type ArtifactPrioritySupport,
  ArtifactPrioritySurface,
} from "@repo/app/shared/lib/artifact-priority-ownership";

export function documentRowPrioritySupport(
  kind: DocumentRowKind
): ArtifactPrioritySupport {
  return ARTIFACT_PRIORITY_SUPPORT[DOCUMENT_ROW_PRIORITY_SURFACE[kind]];
}

export type DocumentRowKind = DocumentRowItem["kind"];

const DOCUMENT_ROW_PRIORITY_SURFACE: Readonly<
  Record<DocumentRowKind, ArtifactPrioritySurface>
> = {
  document: ArtifactPrioritySurface.Artifact,
  project: ArtifactPrioritySurface.Project,
  branch: ArtifactPrioritySurface.Branch,
  session: ArtifactPrioritySurface.Session,
};
