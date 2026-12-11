"use client";

import {
  type ArtifactLinkEndpoint,
  ArtifactType,
} from "@repo/api/src/types/artifact";
import { useBranchDetailsRoute } from "@repo/app/branches/hooks/use-branch-details-route";
import { getDocumentTypeRoute } from "@repo/app/documents/lib/document-navigation";
import { getSessionRoute } from "@repo/app/shared/lib/artifact-detail-routes";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { documentLinkedArtifactGroups } from "./document-linked-artifact-groups";
import {
  type LinkedArtifactGroupsRender,
  ResolvedLinkedArtifactGroupsScope,
  type ResolvedLinksRead,
} from "./resolved-linked-artifact-groups-scope";

export function DocumentLinkedArtifactGroupsScope({
  active,
  artifactId,
  children,
  read,
}: Readonly<{
  active: boolean;
  artifactId: string;
  children: LinkedArtifactGroupsRender;
  read?: ResolvedLinksRead;
}>) {
  const buildOrgPath = useOrgPath();
  const branchRoute = useBranchDetailsRoute();
  const hrefFor = (endpoint: ArtifactLinkEndpoint): string | null => {
    const route =
      endpoint.type === ArtifactType.Branch
        ? branchRoute(endpoint)
        : endpointRoute(endpoint);
    return route ? buildOrgPath(route) : null;
  };
  return (
    <ResolvedLinkedArtifactGroupsScope
      artifactId={artifactId}
      enabled={active}
      read={read}
      readsCloud
      toGroups={(links, pageArtifactId) =>
        documentLinkedArtifactGroups(links, pageArtifactId, hrefFor)
      }
    >
      {children}
    </ResolvedLinkedArtifactGroupsScope>
  );
}

function endpointRoute(endpoint: ArtifactLinkEndpoint): string | null {
  switch (endpoint.type) {
    case ArtifactType.Document:
      return getDocumentTypeRoute(endpoint.subtype, endpoint.slug);
    case ArtifactType.Session:
      return getSessionRoute(endpoint.id);
    default:
      return null;
  }
}
