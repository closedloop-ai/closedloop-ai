import {
  ARTIFACT_LINK_ORIGIN_METADATA_KEY,
  ArtifactLinkOrigin,
  LinkType,
} from "@repo/api/src/types/artifact";
import type { Document } from "@repo/api/src/types/document";
import type { TransactionClient } from "@repo/database";
import { stampArtifactLinkOrigin } from "@/app/artifact-links/link-origin-stamp";
import { nextProducesLinkSortOrder } from "@/app/artifact-links/produces-link-sort-order";
import type { HandledPullRequestEvent } from "./pull-request-action-application";

export async function createLinkageRecords(
  tx: TransactionClient,
  artifact: Pick<Document, "id" | "organizationId" | "projectId" | "slug">,
  pullRequest: HandledPullRequestEvent["pull_request"],
  knownBranchArtifactId?: string
): Promise<void> {
  const existingPrDetail = await tx.pullRequestDetail.findUnique({
    where: { githubId: String(pullRequest.id) },
    select: { artifactId: true, branchArtifactId: true },
  });

  const branchArtifactId =
    knownBranchArtifactId ?? existingPrDetail?.branchArtifactId ?? null;
  const legacyArtifactId = branchArtifactId
    ? null
    : (existingPrDetail?.artifactId ?? null);
  const targetArtifactId = branchArtifactId ?? legacyArtifactId;
  if (!targetArtifactId) {
    return;
  }

  const existingLink = await tx.artifactLink.findFirst({
    where: {
      organizationId: artifact.organizationId,
      sourceId: artifact.id,
      targetId: targetArtifactId,
      linkType: LinkType.Produces,
    },
    select: { id: true },
  });

  if (existingLink) {
    await stampArtifactLinkOrigin(
      tx,
      artifact.organizationId,
      existingLink.id,
      ArtifactLinkOrigin.GithubPullRequestReference
    );
    return;
  }
  const sortOrder = await nextProducesLinkSortOrder(
    tx,
    artifact.organizationId,
    artifact.id
  );
  await tx.artifactLink.create({
    data: {
      organizationId: artifact.organizationId,
      sourceId: artifact.id,
      targetId: targetArtifactId,
      linkType: LinkType.Produces,
      sortOrder,
      metadata: {
        [ARTIFACT_LINK_ORIGIN_METADATA_KEY]:
          ArtifactLinkOrigin.GithubPullRequestReference,
      },
    },
    select: { id: true },
  });
}
