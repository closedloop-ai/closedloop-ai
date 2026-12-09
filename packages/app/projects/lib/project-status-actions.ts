import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { toArtifactStatusFromProject } from "@repo/api/src/types/artifact-status-mapping";
import type { ProjectStatus } from "@repo/api/src/types/project";

/** ISS-14491: projects whose lifecycle is already done do not offer completion. */
export function canMarkProjectComplete(status: ProjectStatus): boolean {
  return toArtifactStatusFromProject(status).root !== ARTIFACT_STATUS_ROOT.Done;
}
