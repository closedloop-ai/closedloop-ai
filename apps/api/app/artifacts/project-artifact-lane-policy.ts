import "server-only";

import type { ProjectArtifactLanePolicy } from "@repo/api/src/types/project-artifact-lane-policy";

export function resolveProjectArtifactLanePolicy(
  _projectId: string,
  _organizationId: string
): Promise<ProjectArtifactLanePolicy | null> {
  return Promise.resolve(null);
}
