"use client";

import { ArtifactType } from "@repo/api/src/types/artifact";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import { useBranchDetailsRoute } from "@repo/app/branches/hooks/use-branch-details-route";
import type { ProjectNavOrigin } from "@repo/app/shared/lib/nav-project-origin";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import type { GenericArtifact } from "../../shared/components/generic-artifact-surface/preview/fixtures";
import { projectArtifactHref } from "../lib/project-artifact-list-helpers";
import { projectArtifactRoute } from "../lib/project-artifact-navigation";
import type { ProjectArtifactReadModel } from "../lib/project-artifact-read-model";

export function ProjectNavOriginProvider({
  teamId,
  projectId,
  children,
}: ProjectNavOrigin & { children: ReactNode }) {
  const value = useMemo(() => ({ teamId, projectId }), [teamId, projectId]);
  return (
    <ProjectNavOriginContext value={value}>{children}</ProjectNavOriginContext>
  );
}

export function useProjectNavOrigin(): ProjectNavOrigin | null {
  return useContext(ProjectNavOriginContext);
}

export function useProjectArtifactRowHref(
  model: ProjectArtifactReadModel
): (row: GenericArtifact) => string | undefined {
  const artifactHref = useProjectArtifactHref();
  return (row) => artifactHref(model.artifactsById.get(row.id));
}

export function useProjectArtifactHref(): (
  artifact: DetailedArtifact | undefined
) => string | undefined {
  const orgPath = useOrgPath();
  const origin = useProjectNavOrigin();
  const branchRoute = useBranchDetailsRoute();
  const route = (artifact: DetailedArtifact): string | null =>
    artifact.type === ArtifactType.Branch
      ? branchRoute(artifact)
      : projectArtifactRoute(artifact);
  return (artifact) =>
    projectArtifactHref(
      artifact?.type,
      artifact && route(artifact),
      orgPath,
      origin
    );
}

const ProjectNavOriginContext = createContext<ProjectNavOrigin | null>(null);
