import type { ArtifactLink } from "@repo/api/src/types/artifact";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { type TransactionClient, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { deriveImplementationEvidence } from "@/app/agent-sessions/service/attribution/derive-implementation-evidence";
import {
  ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY,
  ATTRIBUTION_EVIDENCE_POLICY_FLAG_UNAVAILABLE_LOG_KEY,
  isAttributionEvidenceEnabledForOrganization,
  isAttributionEvidenceReadOffForOrganization,
  isAttributionEvidenceReadOnForOrganization,
  readAttributionEvidenceForRequest,
} from "@/lib/attribution-evidence-policy-feature";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export async function refreshBranchImplementationEvidence(
  tx: TransactionClient,
  organizationId: string,
  branchId: string
): Promise<void> {
  await deriveImplementationEvidence(tx, {
    organizationId,
    branchIds: [branchId],
  });
}

export async function readLinkWriteAttributionEvidence(
  organizationId: string,
  linkType?: string
): Promise<void> {
  if (linkType === undefined || canDeriveImplementation(linkType)) {
    await readAttributionEvidenceForRequest(organizationId);
  }
}

export async function derivedImplementationBranchId(
  organizationId: string,
  link: { linkType: string; sourceId: string; targetId: string }
): Promise<string | null> {
  if (
    !canDeriveImplementation(link.linkType) ||
    isAttributionEvidenceReadOffForOrganization(organizationId) ||
    !(await attributionEvidenceOnForLinkWrite(organizationId))
  ) {
    return null;
  }
  return await implementationBranchId(organizationId, link);
}

async function attributionEvidenceOnForLinkWrite(
  organizationId: string
): Promise<boolean> {
  if (!withDb.inTransaction()) {
    return await isAttributionEvidenceEnabledForOrganization(organizationId);
  }
  if (isAttributionEvidenceReadOnForOrganization(organizationId)) {
    return true;
  }
  if (!isAttributionEvidenceReadOffForOrganization(organizationId)) {
    log.warn(ATTRIBUTION_EVIDENCE_POLICY_FLAG_UNAVAILABLE_LOG_KEY, {
      level: "warn",
      status: "warn",
      featureFlagKey: ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY,
      organizationId,
      reason: LINK_WRITE_FLAG_UNREAD_IN_TRANSACTION,
    });
  }
  return false;
}

export const LINK_WRITE_FLAG_UNREAD_IN_TRANSACTION =
  "link_write_flag_unread_in_transaction" as const;

export async function deletedLinkImplementationBranchId(
  id: string,
  organizationId: string
): Promise<string | null> {
  if (isAttributionEvidenceReadOffForOrganization(organizationId)) {
    return null;
  }
  const existing = await withDb((db) =>
    db.artifactLink.findFirst({
      where: { id, organizationId },
      select: { sourceId: true, targetId: true, linkType: true },
    })
  );
  return existing
    ? await derivedImplementationBranchId(organizationId, existing)
    : null;
}

export function linkWriteRecord(
  organizationId: string,
  derivedBranchId: string | null,
  recordCreated: RecordWriteInTransaction<ArtifactLink> | undefined
): RecordWriteInTransaction<ArtifactLink> | undefined {
  if (derivedBranchId === null && !recordCreated) {
    return;
  }
  return async (tx, link) => {
    if (derivedBranchId !== null) {
      await refreshBranchImplementationEvidence(
        tx,
        organizationId,
        derivedBranchId
      );
    }
    await recordCreated?.(tx, link);
  };
}

function canDeriveImplementation(linkType: string): boolean {
  return linkType === LinkType.Produces || linkType === LinkType.RelatesTo;
}

async function implementationBranchId(
  organizationId: string,
  link: { linkType: string; sourceId: string; targetId: string }
): Promise<string | null> {
  if (!canDeriveImplementation(link.linkType)) {
    return null;
  }
  const branch = await findArtifactOfType(
    organizationId,
    link.targetId,
    ArtifactType.Branch
  );
  if (!branch || link.linkType === LinkType.Produces) {
    return branch;
  }
  return (await findArtifactOfType(
    organizationId,
    link.sourceId,
    ArtifactType.Session
  ))
    ? branch
    : null;
}

async function findArtifactOfType(
  organizationId: string,
  id: string,
  type: ArtifactType
): Promise<string | null> {
  const artifact = await withDb((db) =>
    db.artifact.findFirst({
      where: { id, organizationId, type },
      select: { id: true },
    })
  );
  return artifact?.id ?? null;
}
