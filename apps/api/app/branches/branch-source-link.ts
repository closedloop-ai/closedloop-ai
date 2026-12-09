import {
  type ArtifactLinkOrigin,
  LinkType,
} from "@repo/api/src/types/artifact";
import type { PullRequestArtifactLinkResult } from "@repo/api/src/types/pull-request-artifact-link";
import type { TransactionClient } from "@repo/database";
import { deriveImplementationEvidence } from "@/app/agent-sessions/service/attribution/derive-implementation-evidence";
import { stampArtifactLinkOrigin } from "@/app/artifact-links/link-origin-stamp";
import { nextProducesLinkSortOrder } from "@/app/artifact-links/produces-link-sort-order";
import { isAttributionEvidenceReadOnForOrganization } from "@/lib/attribution-evidence-policy-feature";

export type BranchSourceLinkInput = {
  organizationId: string;
  sourceArtifactId: string | null;
  branchArtifactId: string;
  origin?: ArtifactLinkOrigin;
};

export async function writeBranchSourceLink(
  tx: TransactionClient,
  input: BranchSourceLinkInput
): Promise<PullRequestArtifactLinkResult[]> {
  const { sourceArtifactId } = input;
  if (!sourceArtifactId) {
    return [];
  }
  const sortOrder = await nextProducesLinkSortOrder(
    tx,
    input.organizationId,
    sourceArtifactId
  );
  const link = await tx.artifactLink.upsert({
    where: {
      sourceId_targetId_linkType: {
        sourceId: sourceArtifactId,
        targetId: input.branchArtifactId,
        linkType: LinkType.Produces,
      },
    },
    create: {
      organizationId: input.organizationId,
      sourceId: sourceArtifactId,
      targetId: input.branchArtifactId,
      linkType: LinkType.Produces,
      sortOrder,
    },
    update: {},
    select: { id: true },
  });
  if (input.origin) {
    await stampArtifactLinkOrigin(
      tx,
      input.organizationId,
      link.id,
      input.origin
    );
  }
  if (isAttributionEvidenceReadOnForOrganization(input.organizationId)) {
    await deriveImplementationEvidence(tx, {
      organizationId: input.organizationId,
      branchIds: [input.branchArtifactId],
    });
  }

  return [{ sourceArtifactId, linkId: link.id }];
}
