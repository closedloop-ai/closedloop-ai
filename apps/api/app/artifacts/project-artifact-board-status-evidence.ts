import type { ProjectArtifactBoardFilters } from "@repo/api/src/types/project-artifact-board-page";
import { BoardStatusEvidence } from "./project-artifact-board-roots";

export function resolveBoardStatusEvidence(
  filters: ProjectArtifactBoardFilters | undefined
): BoardStatusEvidence {
  if (!filters?.statuses?.length) {
    return BoardStatusEvidence.Stored;
  }
  return BoardStatusEvidence.Projected;
}
