import {
  type ArtifactCollaboratorEntry,
  CollaboratorArtifactType,
} from "@repo/api/src/types/artifact-collaborators";
import type { BranchRow } from "./branch-row";

export function branchRowsWithArtifactInteractions(
  rows: readonly BranchRow[],
  entries: ReadonlyMap<string, ArtifactCollaboratorEntry> | undefined,
  awaitingFirstRead = false
): BranchRow[] {
  return rows.map((row) => {
    const entry = entries?.get(row.id);
    if (awaitingFirstRead && !entries?.has(row.id)) {
      return { ...row, commentCountLoading: true };
    }
    if (
      entry?.artifactType !== CollaboratorArtifactType.Branch ||
      entry.commentCount === undefined
    ) {
      return row;
    }
    return { ...row, commentCount: entry.commentCount };
  });
}
