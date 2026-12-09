import { ArtifactType } from "@repo/api/src/types/artifact";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import { getArtifactRoute } from "../../documents/lib/document-navigation";
import { getSessionRoute } from "../../shared/lib/artifact-detail-routes";

export function projectArtifactRoute(
  artifact: DetailedArtifact
): string | null {
  if (artifact.type === ArtifactType.Document) {
    return getArtifactRoute(artifact);
  }
  if (artifact.type === ArtifactType.Session) {
    return getSessionRoute(artifact.id);
  }
  return artifact.externalUrl;
}
