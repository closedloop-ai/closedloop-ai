import {
  type ArtifactLinkWithEndpoints,
  type CreateArtifactLinkInput,
  LinkType,
} from "@repo/api/src/types/artifact";
import { isSyncOwnedArtifactLink } from "@repo/api/src/types/artifact-link-ownership";
import {
  LINKED_ARTIFACT_RELATIONSHIP_LABELS,
  LinkEnd,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifact-groups";

export type LinkedArtifactRelationship = Readonly<{
  linkType: LinkType;
  end: LinkEnd;
}>;

export const LinkedArtifactAddRelationship = {
  Produces: { linkType: LinkType.Produces, end: LinkEnd.Source },
  ProducedBy: { linkType: LinkType.Produces, end: LinkEnd.Target },
  Blocking: { linkType: LinkType.Blocks, end: LinkEnd.Source },
  BlockedBy: { linkType: LinkType.Blocks, end: LinkEnd.Target },
  RelatedTo: { linkType: LinkType.RelatesTo, end: LinkEnd.Source },
} as const satisfies Record<string, LinkedArtifactRelationship>;
export type LinkedArtifactAddRelationship =
  (typeof LinkedArtifactAddRelationship)[keyof typeof LinkedArtifactAddRelationship];

export function linkedArtifactRelationshipLabel(
  relationship: LinkedArtifactRelationship
): string {
  return LINKED_ARTIFACT_RELATIONSHIP_LABELS[relationship.linkType][
    relationship.end
  ];
}

export function createLinkInputFor(
  pageArtifactId: string,
  targetId: string,
  relationship: LinkedArtifactRelationship
): CreateArtifactLinkInput {
  return relationship.end === LinkEnd.Source
    ? {
        sourceId: pageArtifactId,
        targetId,
        linkType: relationship.linkType,
      }
    : {
        sourceId: targetId,
        targetId: pageArtifactId,
        linkType: relationship.linkType,
      };
}

export type LinkedArtifactExistingLink = Readonly<{
  linkId: string;
  removable: boolean;
}>;

export function linkIdByFarId(
  links: readonly ArtifactLinkWithEndpoints[],
  pageArtifactId: string,
  relationship: LinkedArtifactRelationship
): Map<string, LinkedArtifactExistingLink> {
  const byFarId = new Map<string, LinkedArtifactExistingLink>();
  for (const link of links) {
    if (link.linkType !== relationship.linkType) {
      continue;
    }
    const farId = farIdFor(link, pageArtifactId, relationship);
    if (farId === null) {
      continue;
    }
    const removable = !isSyncOwnedArtifactLink(link);
    const existing = byFarId.get(farId);
    if (existing) {
      if (!removable) {
        byFarId.set(farId, { ...existing, removable: false });
      }
      continue;
    }
    byFarId.set(farId, { linkId: link.id, removable });
  }
  return byFarId;
}

function farIdFor(
  link: ArtifactLinkWithEndpoints,
  pageArtifactId: string,
  relationship: LinkedArtifactRelationship
): string | null {
  const pageIsSource = link.sourceId === pageArtifactId;
  const pageIsTarget = link.targetId === pageArtifactId;
  if (relationship.linkType === LinkType.RelatesTo) {
    if (pageIsSource) {
      return link.targetId;
    }
    return pageIsTarget ? link.sourceId : null;
  }
  if (relationship.end === LinkEnd.Source) {
    return pageIsSource ? link.targetId : null;
  }
  return pageIsTarget ? link.sourceId : null;
}
