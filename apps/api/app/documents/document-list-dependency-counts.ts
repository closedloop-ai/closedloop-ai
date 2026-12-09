import { LinkType } from "@repo/api/src/types/artifact";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { z } from "zod";

export async function readDocumentListDependencyCounts(
  organizationId: string,
  artifactIds: readonly string[]
): Promise<ReadonlyMap<string, number>> {
  const requested = [...new Set(artifactIds)];
  if (requested.length === 0) {
    return new Map();
  }
  const rows = await withDb(
    (db) => db.$queryRaw<unknown[]>`
      SELECT ends.artifact_id AS "artifactId",
             COUNT(DISTINCT ends.counterpart_id)::int AS "dependencyCount"
      FROM (
        SELECT source_id AS artifact_id, target_id AS counterpart_id
        FROM artifact_links
        WHERE organization_id = ${organizationId}::uuid
          AND link_type = ${LinkType.Blocks}::"LinkType"
          AND source_id = ANY(${requested}::uuid[])
        UNION ALL
        SELECT target_id AS artifact_id, source_id AS counterpart_id
        FROM artifact_links
        WHERE organization_id = ${organizationId}::uuid
          AND link_type = ${LinkType.Blocks}::"LinkType"
          AND target_id = ANY(${requested}::uuid[])
      ) AS ends
      WHERE ends.artifact_id <> ends.counterpart_id
      GROUP BY ends.artifact_id
    `
  );
  const counts = new Map<string, number>(requested.map((id) => [id, 0]));
  let invalidRowCount = 0;
  let unrequestedRowCount = 0;
  let unattributable = false;
  for (const row of rows) {
    const parsed = dependencyCountRowSchema.safeParse(row);
    if (parsed.success && counts.has(parsed.data.artifactId)) {
      counts.set(parsed.data.artifactId, parsed.data.dependencyCount);
    } else if (parsed.success) {
      unrequestedRowCount += 1;
    } else {
      invalidRowCount += 1;
      const attributed = attributedRowSchema.safeParse(row);
      if (attributed.success && counts.has(attributed.data.artifactId)) {
        counts.delete(attributed.data.artifactId);
      } else {
        unattributable = true;
      }
    }
  }
  if (invalidRowCount > 0) {
    log.warn("telemetry.enrichment_failed", {
      enrichmentKind: "document_dependency_counts",
      errorClass: "InvalidDependencyCount",
      organizationId,
      invalidRowCount,
      requestedCount: requested.length,
    });
  }
  if (unrequestedRowCount > 0) {
    log.warn("telemetry.enrichment_failed", {
      enrichmentKind: "document_dependency_counts",
      errorClass: "UnrequestedDependencyCount",
      organizationId,
      unrequestedRowCount,
      requestedCount: requested.length,
    });
  }
  if (unattributable) {
    return new Map();
  }
  return counts;
}

const attributedRowSchema = z.object({ artifactId: z.string() });

const dependencyCountRowSchema = z.object({
  artifactId: z.string(),
  dependencyCount: z.number().int().nonnegative().refine(Number.isSafeInteger),
});
