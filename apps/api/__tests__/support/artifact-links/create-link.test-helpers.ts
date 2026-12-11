import type { ArtifactLink } from "@repo/api/src/types/artifact";
import type { Result } from "@repo/api/src/types/result";
import type { CreateArtifactLinkFailure } from "@/app/artifact-links/service";

export function unwrapCreatedLink(
  result: Result<ArtifactLink, CreateArtifactLinkFailure>
): ArtifactLink {
  if (!result.ok) {
    throw new Error(
      `Expected createLink to succeed, got failure ${result.error}`
    );
  }
  return result.value;
}
