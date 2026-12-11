import { useMemo } from "react";
import {
  type ArtifactListRememberedViewOptions,
  artifactListProjectView,
} from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import { PROJECT_DEFAULT_GROUP_BY } from "./project-default-group-by";

export function projectArtifactRememberedView(
  teamId: string,
  projectId: string
): ArtifactListRememberedViewOptions {
  return {
    declaration: artifactListProjectView(
      `/teams/${teamId}/projects/${projectId}`,
      PROJECT_DEFAULT_GROUP_BY
    ),
    key:
      teamId && projectId
        ? projectArtifactViewBaseKey(teamId, projectId)
        : null,
  };
}

export function useProjectArtifactRememberedView(
  teamId: string,
  projectId: string,
  universes: ArtifactListRememberedViewOptions["universes"]
): ArtifactListRememberedViewOptions {
  const view = useMemo(
    () => projectArtifactRememberedView(teamId, projectId),
    [teamId, projectId]
  );
  return useMemo(() => ({ ...view, universes }), [universes, view]);
}

export function projectArtifactViewBaseKey(
  teamId: string,
  projectId: string
): string {
  return `table:view:project-artifacts-portable:${teamId}:${projectId}`;
}
