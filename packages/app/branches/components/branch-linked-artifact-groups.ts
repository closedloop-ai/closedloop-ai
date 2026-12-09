import {
  type ArtifactLinkEndpoint,
  type ArtifactLinkWithEndpoints,
  ArtifactType,
} from "@repo/api/src/types/artifact";
import type { BranchPageDetail } from "@repo/api/src/types/branch";
import { pullRequestLifecycleLabel } from "@repo/app/github/lib/pull-request-lifecycle";
import type { LinkedArtifactTableGroup } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-linked-artifacts-table";
import { linkedArtifactGroups } from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifact-groups";

export type BranchLinkedArtifactHosts = {
  detail: BranchPageDetail;
  getArtifactHref?: (slug: string) => string | null;
  getSessionHref?: (sessionArtifactId: string) => string;
};

export function branchLinkedArtifactGroups(
  { getArtifactHref, getSessionHref }: BranchLinkedArtifactHosts,
  links: readonly ArtifactLinkWithEndpoints[],
  pageArtifactId: string
): LinkedArtifactTableGroup[] {
  return linkedArtifactGroups({
    hrefFor: (endpoint) =>
      endpointHref(endpoint, getArtifactHref, getSessionHref),
    links,
    pageArtifactId,
    pullRequestStatus: pullRequestLifecycleLabel,
  });
}

function endpointHref(
  endpoint: ArtifactLinkEndpoint,
  getArtifactHref: BranchLinkedArtifactHosts["getArtifactHref"],
  getSessionHref: BranchLinkedArtifactHosts["getSessionHref"]
): string | null {
  switch (endpoint.type) {
    case ArtifactType.Document:
      return endpoint.slug ? (getArtifactHref?.(endpoint.slug) ?? null) : null;
    case ArtifactType.Session:
      return getSessionHref ? getSessionHref(endpoint.id) : null;
    default:
      return null;
  }
}
