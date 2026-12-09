import { DocumentType } from "@repo/api/src/types/document";
import {
  type ArtifactReference,
  parseArtifactReferences,
} from "@repo/github/artifact-reference-parser";

export function pickPrimaryArtifactReference(
  refs: ArtifactReference[]
): ArtifactReference | undefined {
  const planRef = refs.find(
    (ref) => ref.docType === DocumentType.ImplementationPlan
  );
  if (planRef) {
    return planRef;
  }
  return refs.find((ref) => ref.docType === DocumentType.Feature);
}

export function pickPullRequestArtifactReference(pullRequest: {
  title?: string | null;
  body?: string | null;
}): ArtifactReference | undefined {
  return pickPrimaryArtifactReference(
    parseArtifactReferences(
      pullRequest.title,
      pullRequest.body,
      process.env.NEXT_PUBLIC_APP_URL
    )
  );
}
