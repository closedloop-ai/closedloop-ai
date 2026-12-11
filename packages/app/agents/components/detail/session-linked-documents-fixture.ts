import {
  type ArtifactLinkEndpoint,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import {
  linkEndpoint,
  resolvedLink,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/linked-artifact-fixtures";

export const sessionDocumentEndpoints = [
  documentEndpoint("issue", "ISS-4544", ArtifactSubtype.Feature),
  documentEndpoint("feature", "FEA-4375", ArtifactSubtype.Feature),
  documentEndpoint("prd", "PRD-538", ArtifactSubtype.Prd),
  documentEndpoint("plan", "PLN-988", ArtifactSubtype.ImplementationPlan),
  documentEndpoint("doc", "DOC-1", ArtifactSubtype.Doc),
];

export const manySessionDocumentEndpoints = [
  ...sessionDocumentEndpoints,
  ...Array.from({ length: 4 }, (_, index) =>
    documentEndpoint(`extra-${index}`, `DOC-${index + 2}`, ArtifactSubtype.Doc)
  ),
];

export function createSessionResolvedDocumentLinks(
  sessionId: string,
  documents: readonly ArtifactLinkEndpoint[] = sessionDocumentEndpoints
) {
  const source = linkEndpoint({ id: sessionId, type: ArtifactType.Session });
  return documents.map((target) =>
    resolvedLink(`link-${target.id}`, LinkType.RelatesTo, source, target)
  );
}

function documentEndpoint(
  id: string,
  slug: string,
  subtype: ArtifactLinkEndpoint["subtype"]
): ArtifactLinkEndpoint {
  return linkEndpoint({
    id,
    name: `Name of ${slug}`,
    slug,
    subtype,
    type: ArtifactType.Document,
  });
}
