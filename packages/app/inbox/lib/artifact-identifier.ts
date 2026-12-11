import { ArtifactType } from "@repo/api/src/types/artifact";
import type { NotificationArtifact } from "@repo/api/src/types/notification-api";

export function artifactIdentifier(
  artifact: Pick<NotificationArtifact, "type" | "slug" | "prNumber">
): string | null {
  if (artifact.slug) {
    return artifact.slug;
  }
  if (artifact.type === ArtifactType.Branch && artifact.prNumber) {
    return `BR-${artifact.prNumber}`;
  }
  return null;
}
