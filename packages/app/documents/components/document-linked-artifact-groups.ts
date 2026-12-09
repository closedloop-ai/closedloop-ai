import type {
  ArtifactLinkEndpoint,
  ArtifactLinkWithEndpoints,
} from "@repo/api/src/types/artifact";
import { pullRequestLifecycleLabel } from "@repo/app/github/lib/pull-request-lifecycle";
import type { LinkedArtifactTableGroup } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-linked-artifacts-table";
import { linkedArtifactGroups } from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifact-groups";

export function documentLinkedArtifactGroups(
  links: readonly ArtifactLinkWithEndpoints[],
  pageArtifactId: string,
  hrefFor: (endpoint: ArtifactLinkEndpoint) => string | null
): LinkedArtifactTableGroup[] {
  return linkedArtifactGroups({
    hrefFor,
    links,
    pageArtifactId,
    pullRequestStatus: pullRequestLifecycleLabel,
  });
}
