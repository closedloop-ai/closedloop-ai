import { LinkType } from "@repo/api/src/types/artifact";
import { OperationSource } from "@repo/api/src/types/attribution-evidence";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-pr-link-metadata";
import { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY,
  ATTRIBUTION_EVIDENCE_POLICY_FLAG_UNAVAILABLE_LOG_KEY,
  evaluateAttributionEvidenceForOrganization,
} from "@/lib/attribution-evidence-policy-feature";
import type { AgentSessionUpsertTx } from "../records";

export async function syncSessionEvidenceLinks(
  organizationId: string,
  agentSessionIds: readonly string[]
): Promise<void> {
  const sessionIds = [...new Set(agentSessionIds)];
  if (sessionIds.length === 0) {
    return;
  }
  const enabled =
    await evaluateAttributionEvidenceForOrganization(organizationId);
  if (enabled === false) {
    return;
  }
  const deferred: string[] = [];
  for (const agentSessionId of sessionIds) {
    const session = { organizationId, agentSessionId };
    try {
      if (enabled === null) {
        deferred.push(agentSessionId);
        await withDb((db) => markLinksStale(db, session));
        continue;
      }
      await withDb.tx((tx) => applySessionEvidenceLinks(tx, session));
    } catch (error) {
      log.warn("session evidence link sync failed; next sync retries", {
        level: "warn",
        status: "warn",
        organizationId,
        agentSessionId,
        error: parseError(error),
      });
    }
  }
  if (deferred.length > 0) {
    log.warn(ATTRIBUTION_EVIDENCE_POLICY_FLAG_UNAVAILABLE_LOG_KEY, {
      level: "warn",
      status: "warn",
      featureFlagKey: ATTRIBUTION_EVIDENCE_POLICY_FLAG_KEY,
      organizationId,
      deferredSessionCount: deferred.length,
      agentSessionIds: deferred.slice(0, DEFERRED_SESSION_SAMPLE),
    });
  }
}

export function collectPostCommitSession(
  sessionIds: string[],
  agentSessionId: string | undefined
): void {
  if (agentSessionId) {
    sessionIds.push(agentSessionId);
  }
}

export function collectPostCommitSessions(
  sessionIds: string[],
  agentSessionIds: readonly string[] | undefined
): void {
  sessionIds.push(...(agentSessionIds ?? []));
}

const DEFERRED_SESSION_SAMPLE = 20;

export async function applySessionEvidenceLinks(
  tx: AgentSessionUpsertTx,
  session: { organizationId: string; agentSessionId: string }
): Promise<void> {
  const snapshot = await tx.agentSessionOperationEvidenceSnapshot.findFirst({
    where: {
      agentSessionId: session.agentSessionId,
      organizationId: session.organizationId,
    },
    select: { digest: true },
  });
  await writeEvidenceLinks(tx, session);
  if (snapshot) {
    await tx.agentSessionOperationEvidenceSnapshot.updateMany({
      where: {
        agentSessionId: session.agentSessionId,
        organizationId: session.organizationId,
        digest: snapshot.digest,
      },
      data: { linksSyncedDigest: snapshot.digest },
    });
  }
}

function markLinksStale(
  db: Pick<AgentSessionUpsertTx, "agentSessionOperationEvidenceSnapshot">,
  session: { organizationId: string; agentSessionId: string }
) {
  return db.agentSessionOperationEvidenceSnapshot.updateMany({
    where: {
      agentSessionId: session.agentSessionId,
      organizationId: session.organizationId,
    },
    data: { linksSyncedDigest: null },
  });
}

async function writeEvidenceLinks(
  tx: AgentSessionUpsertTx,
  input: { organizationId: string; agentSessionId: string }
): Promise<void> {
  const { organizationId, agentSessionId } = input;
  const evidence = await tx.agentSessionOperationEvidence.findMany({
    where: {
      organizationId,
      agentSessionId,
      source: { not: OperationSource.Repository },
      targetArtifactId: { not: null },
      NOT: { targetArtifactId: agentSessionId },
    },
    distinct: ["targetArtifactId"],
    select: { targetArtifactId: true },
  });
  const evidenceTargetIds = evidence.flatMap(
    (row) => row.targetArtifactId ?? []
  );
  const artifacts =
    evidenceTargetIds.length === 0
      ? []
      : await tx.artifact.findMany({
          where: { organizationId, id: { in: evidenceTargetIds } },
          select: { id: true },
        });
  const targetIds = artifacts.map((artifact) => artifact.id);
  await tx.$executeRaw`
    UPDATE artifact_links
    SET metadata = metadata - 'linkKind'
    WHERE organization_id = ${organizationId}::uuid
      AND source_id = ${agentSessionId}::uuid
      AND link_type = ${LinkType.RelatesTo}::"LinkType"
      AND metadata ->> 'linkKind' = ${SessionArtifactLinkKind.SessionEvidence}
      AND (metadata - 'linkKind') <> '{}'::jsonb
      AND NOT (target_id = ANY(${targetIds}::uuid[]))
  `;
  await tx.artifactLink.deleteMany({
    where: {
      organizationId,
      sourceId: agentSessionId,
      linkType: LinkType.RelatesTo,
      metadata: {
        path: ["linkKind"],
        equals: SessionArtifactLinkKind.SessionEvidence,
      },
      ...(targetIds.length > 0 ? { targetId: { notIn: targetIds } } : {}),
    },
  });
  if (targetIds.length === 0) {
    return;
  }
  await tx.artifactLink.createMany({
    data: targetIds.map((targetId) => ({
      organizationId,
      sourceId: agentSessionId,
      targetId,
      linkType: LinkType.RelatesTo,
      metadata: { linkKind: SessionArtifactLinkKind.SessionEvidence },
    })),
    skipDuplicates: true,
  });
}
