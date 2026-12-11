import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { documentRowFromArtifact } from "@repo/app/documents/lib/artifact-row-adapter";

export type ProjectsById = ReadonlyMap<string, DocumentRowData["project"]>;

export function treeDocumentRows(
  tree: ProjectTreeResponse | null | undefined,
  projectsById: ProjectsById
): DocumentRowData[] {
  if (!tree) {
    return [];
  }
  const seen = new Set<string>();
  const rows: DocumentRowData[] = [];
  for (const node of tree.nodes) {
    for (const artifact of [node.root, ...node.children]) {
      if (seen.has(artifact.id)) {
        continue;
      }
      seen.add(artifact.id);
      const row = documentRowFromArtifact(
        artifact,
        artifact.projectId === null
          ? null
          : (projectsById.get(artifact.projectId) ?? null)
      );
      if (row) {
        rows.push(row);
      }
    }
  }
  return rows;
}
