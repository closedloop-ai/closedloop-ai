import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import {
  findProjectArtifact,
  projectArtifactRouteSegment,
} from "../projects/project-artifacts";
import { artifactsForKind } from "./specialized-artifact-fixtures";
import type { SpecializedArtifactKind } from "./specialized-artifact-kinds";

export function resolveSpecializedArtifactForRoute({
  kind,
  projectId,
  routeKey,
}: {
  kind: SpecializedArtifactKind;
  projectId?: string | null;
  routeKey: string;
}): GenericArtifact | undefined {
  const ownFixture = findSpecializedArtifactFixture(kind, routeKey);
  if (ownFixture) {
    return ownFixture;
  }
  const projectArtifact = findProjectArtifact(projectId, routeKey);
  if (!projectArtifact) {
    return undefined;
  }
  return projectArtifactRouteSegment(projectArtifact) === kind
    ? projectArtifact
    : undefined;
}

export function findSpecializedArtifactFixture(
  kind: SpecializedArtifactKind,
  routeKey: string
): GenericArtifact | undefined {
  return artifactsForKind(kind).find(
    (artifact) => artifact.id === routeKey || artifact.slug === routeKey
  );
}
