import type { ATTRIBUTION_CONTRACT_VERSION } from "@repo/api/src/types/attribution-evidence";
import { withDb } from "@repo/database";
import { isRelationshipKind } from "@repo/lib/attribution/allocation-inputs";
import { qualifiesForWritingCost } from "@repo/lib/attribution/classify-operation";
import { logicalSessionCopies } from "@/app/agent-sessions/service/attribution/session-allocation-copies";
import { receiptBoundEvidenceSql } from "@/app/agent-sessions/service/evidence-provenance";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";

export const DOCUMENT_COST_ATTRIBUTION_CONTRACT_VERSION: typeof ATTRIBUTION_CONTRACT_VERSION = 1;

export type DocumentWritingEvidence = {
  writersByArtifact: Map<string, Set<string>>;
  logicalSessionByRecord: Map<string, string>;
  unattributedArtifactIds: Set<string>;
};

export type WindowShares = Map<string, number | null>;

export type SessionShares = Map<string, WindowShares[]>;

export async function readDocumentWritingEvidence(
  organizationId: string,
  artifactIds: readonly string[]
): Promise<DocumentWritingEvidence> {
  const rows =
    artifactIds.length === 0
      ? []
      : await withDb(
          (db) =>
            db.$queryRaw<
              {
                agentSessionId: string;
                targetArtifactId: string | null;
                relationshipKind: string;
              }[]
            >`
            SELECT agent_session_id AS "agentSessionId",
              target_artifact_id AS "targetArtifactId",
              relationship_kind AS "relationshipKind"
            FROM agent_session_operation_evidence
            WHERE organization_id = ${organizationId}::uuid
              AND target_artifact_id = ANY(${[...artifactIds]}::uuid[])
              AND ${receiptBoundEvidenceSql()}
          `
        );
  const writerRecords = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.targetArtifactId) {
      continue;
    }
    if (
      isRelationshipKind(row.relationshipKind) &&
      qualifiesForWritingCost(row.relationshipKind)
    ) {
      addTo(writerRecords, row.targetArtifactId, row.agentSessionId);
    }
  }
  const writerSessions = [...writerRecords.values()].flatMap((ids) => [...ids]);
  const copies = await logicalSessionCopies(organizationId, [
    ...new Set(writerSessions),
  ]);
  const holdingUsage = await sessionsWithUsage(
    organizationId,
    writerSessions.flatMap((id) => copies.get(id) ?? [id])
  );
  const writersByArtifact = new Map<string, Set<string>>();
  const logicalSessionByRecord = new Map<string, string>();
  for (const [artifactId, sessionIds] of writerRecords) {
    const records = new Set<string>();
    for (const id of sessionIds) {
      const group = copies.get(id) ?? [id];
      const logicalId = group.reduce((least, copy) =>
        copy < least ? copy : least
      );
      for (const record of usageCopies(group, id, holdingUsage)) {
        records.add(record);
        logicalSessionByRecord.set(record, logicalId);
      }
    }
    writersByArtifact.set(artifactId, records);
  }
  const unattributedArtifactIds = new Set<string>();
  for (const artifactId of artifactIds) {
    if ((writersByArtifact.get(artifactId)?.size ?? 0) === 0) {
      unattributedArtifactIds.add(artifactId);
    }
  }
  return { writersByArtifact, logicalSessionByRecord, unattributedArtifactIds };
}

function usageCopies(
  copies: readonly string[],
  writer: string,
  holdingUsage: ReadonlySet<string>
): string[] {
  const holding = copies.filter((copy) => holdingUsage.has(copy));
  return holding.length === 0 ? [writer] : holding;
}

async function sessionsWithUsage(
  organizationId: string,
  sessionIds: readonly string[]
): Promise<Set<string>> {
  if (sessionIds.length === 0) {
    return new Set();
  }
  const rows = await readInIdChunks([...new Set(sessionIds)], (chunk) =>
    withDb((db) =>
      db.sessionDetail.findMany({
        where: {
          artifactId: { in: chunk },
          artifact: { organizationId },
          tokenEvents: { some: {} },
        },
        select: { artifactId: true },
      })
    )
  );
  return new Set(rows.map((row) => row.artifactId));
}

function addTo(map: Map<string, Set<string>>, key: string, value: string) {
  const values = map.get(key) ?? new Set<string>();
  values.add(value);
  map.set(key, values);
}
