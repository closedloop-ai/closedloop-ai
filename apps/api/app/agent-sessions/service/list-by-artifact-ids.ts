import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { Prisma, withDb } from "@repo/database";
import { sessionTranscriptGroupKey } from "../transcript-availability";
import { isUuid } from "./coercion";
import { loadListCustomFieldValues } from "./list-custom-field-values";
import { loadListTranscriptVerdicts } from "./list-transcript-dispositions";
import { withLogicalSessionUsageForRecords } from "./logical-session-usage";
import { toSessionListItem } from "./projections";
import { agentSessionListSelectForOrganization } from "./records";

export async function listSessionsByArtifactIds(
  organizationId: string,
  artifactIds: readonly string[],
  limit?: number
): Promise<AgentSessionListItem[]> {
  const ids = [...new Set(artifactIds)].filter(isUuid);
  if (ids.length === 0) {
    return [];
  }

  const orderedIds = await readOrderedSessionIds(organizationId, ids, limit);
  const unorderedRecords = await withDb((db) =>
    db.sessionDetail.findMany({
      where: {
        artifactId: { in: orderedIds },
        artifact: { is: { organizationId } },
      },
      select: agentSessionListSelectForOrganization(organizationId),
    })
  );
  const recordById = new Map(
    unorderedRecords.map((record) => [record.artifactId, record])
  );
  const storedRecords = orderedIds.flatMap((id) => {
    const record = recordById.get(id);
    return record === undefined ? [] : [record];
  });

  const records = await withLogicalSessionUsageForRecords(
    organizationId,
    storedRecords
  );
  const transcriptVerdictByKey = await loadListTranscriptVerdicts(
    organizationId,
    records
  );
  const customFieldValuesBySessionId = await loadListCustomFieldValues(
    organizationId,
    records.map((record) => record.artifactId)
  );

  return records.map((record) =>
    toSessionListItem(
      record,
      transcriptVerdictByKey.get(
        sessionTranscriptGroupKey({
          computeTargetId: record.computeTarget.id,
          externalSessionId: record.externalSessionId,
        })
      ),
      undefined,
      customFieldValuesBySessionId === null
        ? undefined
        : (customFieldValuesBySessionId.get(record.artifactId) ?? [])
    )
  );
}

async function readOrderedSessionIds(
  organizationId: string,
  ids: readonly string[],
  limit: number | undefined
): Promise<string[]> {
  const limitSql =
    limit === undefined
      ? Prisma.empty
      : Prisma.sql`LIMIT ${Math.max(1, limit)}`;
  const rows = await withDb(
    (db) => db.$queryRaw<{ artifactId: string }[]>`
      SELECT sd.artifact_id AS "artifactId"
      FROM session_detail sd
      JOIN artifacts a ON a.id = sd.artifact_id
      WHERE sd.artifact_id = ANY(${[...ids]}::uuid[])
        AND a.organization_id = ${organizationId}::uuid
      ORDER BY COALESCE(sd.merged_last_activity_at, sd.last_activity_at) DESC,
               sd.session_started_at DESC,
               sd.artifact_id DESC
      ${limitSql}
    `
  );
  return rows.map((row) => row.artifactId);
}
