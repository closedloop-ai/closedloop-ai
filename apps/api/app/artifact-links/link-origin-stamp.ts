import {
  ARTIFACT_LINK_ORIGIN_METADATA_KEY,
  type ArtifactLinkOrigin,
  SYNC_OWNED_ARTIFACT_LINK_ORIGINS,
} from "@repo/api/src/types/artifact";
import type { TransactionClient } from "@repo/database";

export async function stampArtifactLinkOrigin(
  tx: TransactionClient,
  organizationId: string,
  linkId: string,
  origin: ArtifactLinkOrigin
): Promise<void> {
  await tx.$executeRaw`
    UPDATE artifact_links
    SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(${ARTIFACT_LINK_ORIGIN_METADATA_KEY}::text, ${origin}::text)
    WHERE id = ${linkId}::uuid
      AND organization_id = ${organizationId}::uuid
      AND COALESCE(metadata ->> ${ARTIFACT_LINK_ORIGIN_METADATA_KEY}::text, '') <> ALL(${[...SYNC_OWNED_ARTIFACT_LINK_ORIGINS]}::text[])
      AND (metadata IS NULL
        OR metadata ->> ${ARTIFACT_LINK_ORIGIN_METADATA_KEY}::text IS DISTINCT FROM ${origin}::text)
  `;
}
