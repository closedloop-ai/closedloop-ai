import type { SessionLinkedArtifact } from "@repo/api/src/types/agent-session";
import {
  getDocumentTypeRoute,
  withOrgSlug,
} from "@repo/app/documents/lib/document-navigation";
export function buildArtifactWebHref(
  webAppOrigin: string,
  orgSlug: string,
  artifact: SessionLinkedArtifact
): string | null {
  const route = withOrgSlug(
    orgSlug,
    getDocumentTypeRoute(artifact.documentType, artifact.slug)
  );
  return route === null ? null : `${webAppOrigin}${route}`;
}
