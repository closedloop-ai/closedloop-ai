import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import type { OperationClaim } from "@repo/api/src/types/operation-claims";
import { operationClaimSchema } from "@repo/api/src/types/operation-claims-schema";
import { ProvenanceRelationshipKind } from "@repo/api/src/types/provenance-relationship";
import { Prisma } from "@repo/database";
import { ATTRIBUTION_POLICY_VERSION } from "@repo/lib/attribution/classify-operation";
import { log } from "@repo/observability/log";
import { participationProvenanceKind } from "../provenance-eligibility";
import type { AgentSessionUpsertTx } from "../records";
import { recordSessionAllocationInvalidation } from "./allocation-invalidation-sink";

const REPOSITORY_EVIDENCE_EXTRACTOR_VERSION = 0;

type Scope =
  | { organizationId: string; sessionIds: readonly string[] }
  | { organizationId: string; branchIds: readonly string[] };

export async function deriveImplementationEvidence(
  tx: AgentSessionUpsertTx,
  scope: Scope
): Promise<void> {
  const { organizationId } = scope;
  const scopeIds = "sessionIds" in scope ? scope.sessionIds : scope.branchIds;
  if (scopeIds.length === 0) {
    return;
  }
  const links = await readBranchWrites(tx, organizationId, scope);
  const existingCount = links[0]?.existingCount ?? 0;
  const requestsBySession = new Map<string, Map<string, Set<string>> | null>();
  const rows = new Map<string, ImplementationRow>();
  for (const link of links) {
    if (
      !(link.sourceId && link.targetId && link.repositoryFullName) ||
      link.branchName === null ||
      participationProvenanceKind(link) !==
        ProvenanceRelationshipKind.Contribution
    ) {
      continue;
    }
    const recipient = `${link.repositoryFullName}:${link.branchName}`;
    const key = `${link.sourceId}\u0000${recipient}`;
    const held = rows.get(key);
    const associated = new Set([
      ...(held?.associatedArtifactIds ?? []),
      ...link.producerIds,
    ]);
    if (!requestsBySession.has(link.sourceId)) {
      requestsBySession.set(
        link.sourceId,
        joinRepositoryActivity(organizationId, {
          sourceId: link.sourceId,
          repositoryActivity: link.repositoryActivity,
        })
      );
    }
    const requestKeys = joinedRequestKeys(
      requestsBySession.get(link.sourceId),
      link
    );
    rows.set(key, {
      agentSessionId: link.sourceId,
      claimKey: `implementation:${recipient}`,
      branchId: held?.branchId ?? link.targetId,
      repository: link.repositoryFullName,
      headRef: link.branchName,
      associatedArtifactIds: [...associated].sort(),
      ...(requestKeys ? { requestKeys } : {}),
    });
  }
  const changed =
    (rows.size > 0 || existingCount > 0) &&
    (await replaceImplementationRows(
      tx,
      scope,
      rows,
      links[0]?.existingDigest ?? null
    ));
  const named = settledSessionIds(links[0], rows, changed);
  if (named.length > 0) {
    await recordSessionAllocationInvalidation({
      organizationId,
      sessionIds: named,
    });
  }
}

type ImplementationRow = {
  agentSessionId: string;
  claimKey: string;
  branchId: string;
  repository: string;
  headRef: string;
  associatedArtifactIds: string[];
  requestKeys?: string[];
};

type BranchWrite = {
  existingCount: number;
  existingSessionIds: string[];
  existingDigest: string | null;
  pendingSessionIds: string[];
  sourceId: string | null;
  targetId: string | null;
  branchParticipation: string | null;
  metadata: unknown;
  repositoryFullName: string | null;
  branchName: string | null;
  producerIds: string[];
  repositoryActivity: unknown;
  sessionRepository: string | null;
};

function readBranchWrites(
  tx: AgentSessionUpsertTx,
  organizationId: string,
  scope: Scope
): Promise<BranchWrite[]> {
  const linkScope =
    "sessionIds" in scope
      ? Prisma.sql`l.source_id = ANY(${scope.sessionIds}::uuid[])`
      : Prisma.sql`l.target_id = ANY(${scope.branchIds}::uuid[])`;
  const evidenceScope = repositoryEvidenceScope(scope);
  const pendingSessionIds =
    "sessionIds" in scope
      ? Prisma.sql`ARRAY(
          SELECT q.session_artifact_id
          FROM session_allocation_recompute_requests q
          WHERE q.organization_id = ${organizationId}::uuid
            AND q.implementation_pending
            AND q.session_artifact_id = ANY(${scope.sessionIds}::uuid[])
        )`
      : Prisma.sql`ARRAY[]::uuid[]`;
  return tx.$queryRaw<BranchWrite[]>(Prisma.sql`
    SELECT existing.count AS "existingCount",
           existing.session_ids AS "existingSessionIds",
           existing.digest AS "existingDigest",
           ${pendingSessionIds} AS "pendingSessionIds",
           link.source_id AS "sourceId",
           link.target_id AS "targetId",
           link.branch_participation AS "branchParticipation",
           link.metadata,
           branch.repository_full_name AS "repositoryFullName",
           branch.branch_name AS "branchName",
           COALESCE(link.producer_ids, ARRAY[]::uuid[]) AS "producerIds",
           snapshot.repository_activity AS "repositoryActivity",
           detail.repository_full_name AS "sessionRepository"
    FROM (
      SELECT count(*)::int AS count,
             COALESCE(
               array_agg(DISTINCT e.agent_session_id),
               ARRAY[]::uuid[]
             ) AS session_ids,
             ${repositoryEvidenceDigest()} AS digest
      FROM agent_session_operation_evidence e
      WHERE e.organization_id = ${organizationId}::uuid
        AND e.source = ${OperationSource.Repository}
        AND ${evidenceScope}
    ) AS existing
    LEFT JOIN LATERAL (
      SELECT l.source_id, l.target_id, l.branch_participation, l.metadata,
        ARRAY(
          SELECT p.source_id
          FROM artifact_links p
          JOIN artifacts producer ON producer.id = p.source_id
          WHERE p.organization_id = ${organizationId}::uuid
            AND p.target_id = l.target_id
            AND p.link_type = ${LinkType.Produces}::"LinkType"
            AND producer.organization_id = ${organizationId}::uuid
            AND producer.type = ${ArtifactType.Document}::"ArtifactType"
          ORDER BY p.source_id
        ) AS producer_ids
      FROM artifact_links l
      JOIN artifacts session ON session.id = l.source_id
      JOIN artifacts target ON target.id = l.target_id
      WHERE l.organization_id = ${organizationId}::uuid
        AND l.link_type = ${LinkType.RelatesTo}::"LinkType"
        AND session.organization_id = ${organizationId}::uuid
        AND session.type = ${ArtifactType.Session}::"ArtifactType"
        AND target.organization_id = ${organizationId}::uuid
        AND target.type = ${ArtifactType.Branch}::"ArtifactType"
        AND ${linkScope}
    ) AS link ON true
    LEFT JOIN branch_detail branch ON branch.artifact_id = link.target_id
    LEFT JOIN agent_session_operation_evidence_snapshots snapshot
      ON snapshot.agent_session_id = link.source_id
     AND snapshot.organization_id = ${organizationId}::uuid
    LEFT JOIN session_detail detail ON detail.artifact_id = link.source_id
  `);
}

function joinedRequestKeys(
  joined: Map<string, Set<string>> | null | undefined,
  link: {
    branchName: string | null;
    repositoryFullName: string | null;
    sessionRepository: string | null;
  }
): string[] | undefined {
  if (!joined) {
    return undefined;
  }
  const inSessionRepository =
    !link.sessionRepository ||
    link.sessionRepository.toLowerCase() ===
      link.repositoryFullName?.toLowerCase();
  return inSessionRepository && link.branchName !== null
    ? [...(joined.get(link.branchName) ?? [])].sort()
    : [];
}

function joinRepositoryActivity(
  organizationId: string,
  link: { sourceId: string; repositoryActivity: unknown }
): Map<string, Set<string>> | null {
  if (link.repositoryActivity === null) {
    return null;
  }
  if (!Array.isArray(link.repositoryActivity)) {
    log.warn("stored implementation joins are not a claim list", {
      level: "warn",
      status: "warn",
      organizationId,
      agentSessionId: link.sourceId,
    });
    return null;
  }
  const claims: OperationClaim[] = link.repositoryActivity.flatMap((value) => {
    const parsed = operationClaimSchema.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
  const byBranch = new Map<string, Set<string>>();
  for (const claim of claims) {
    if (claim.branch) {
      const requests = byBranch.get(claim.branch) ?? new Set<string>();
      for (const key of claim.requestKeys ?? []) {
        requests.add(key);
      }
      byBranch.set(claim.branch, requests);
    }
  }
  return byBranch;
}

async function replaceImplementationRows(
  tx: AgentSessionUpsertTx,
  scope: Scope,
  rows: ReadonlyMap<string, ImplementationRow>,
  existingDigest: string | null
): Promise<boolean> {
  const { organizationId } = scope;
  const scopeIds = "sessionIds" in scope ? scope.sessionIds : scope.branchIds;
  await tx.agentSessionOperationEvidence.deleteMany({
    where: {
      organizationId,
      source: OperationSource.Repository,
      ...("sessionIds" in scope
        ? { agentSessionId: { in: [...scopeIds] } }
        : { targetArtifactId: { in: [...scopeIds] } }),
    },
  });
  if (rows.size > 0) {
    await tx.agentSessionOperationEvidence.createMany({
      data: [...rows.values()].map((row) => ({
        organizationId,
        agentSessionId: row.agentSessionId,
        claimKey: row.claimKey,
        targetArtifactId: row.branchId,
        relationshipKind: AttributionRelationshipKind.Implementation,
        outcome: OperationEvidenceOutcome.Committed,
        operationKind: OperationKind.Unsupported,
        source: OperationSource.Repository,
        anchors: {
          associatedArtifactIds: row.associatedArtifactIds,
          repositoryOutput: {
            repository: row.repository,
            headRef: row.headRef,
          },
          ...(row.requestKeys ? { requestKeys: row.requestKeys } : {}),
        },
        extractorVersion: REPOSITORY_EVIDENCE_EXTRACTOR_VERSION,
        policyVersion: ATTRIBUTION_POLICY_VERSION,
      })),
      skipDuplicates: true,
    });
    const [stored] = await tx.$queryRaw<{ digest: string | null }[]>(
      Prisma.sql`
        SELECT ${repositoryEvidenceDigest()} AS digest
        FROM agent_session_operation_evidence e
        WHERE e.organization_id = ${organizationId}::uuid
          AND e.source = ${OperationSource.Repository}
          AND ${repositoryEvidenceScope(scope)}
      `
    );
    return stored?.digest !== existingDigest;
  }
  return true;
}

function repositoryEvidenceScope(scope: Scope): Prisma.Sql {
  return "sessionIds" in scope
    ? Prisma.sql`e.agent_session_id = ANY(${scope.sessionIds}::uuid[])`
    : Prisma.sql`e.target_artifact_id = ANY(${scope.branchIds}::uuid[])`;
}

function repositoryEvidenceDigest(): Prisma.Sql {
  return Prisma.sql`md5(
    string_agg(
      (to_jsonb(e) - 'id' - 'created_at' - 'updated_at')::text,
      ',' ORDER BY e.agent_session_id, e.claim_key
    )
  )`;
}

function settledSessionIds(
  read: BranchWrite | undefined,
  rows: ReadonlyMap<string, ImplementationRow>,
  changed: boolean
): string[] {
  const pending = read?.pendingSessionIds ?? [];
  if (changed) {
    return [
      ...pending,
      ...(read?.existingSessionIds ?? []),
      ...[...rows.values()].map((row) => row.agentSessionId),
    ];
  }
  return pending;
}
