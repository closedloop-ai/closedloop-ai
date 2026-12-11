import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { z } from "zod";

export async function readDocumentListParentIds(
  organizationId: string,
  artifactIds: readonly string[]
): Promise<ReadonlyMap<string, string>> {
  const requested = [...new Set(artifactIds)];
  if (requested.length === 0) {
    return new Map();
  }
  let rows: unknown[];
  try {
    rows = await withDb(
      (db) => db.$queryRaw<unknown[]>`
        SELECT a.id AS "artifactId", a.canonical_parent_id AS "parentArtifactId"
        FROM artifacts a
        WHERE a.organization_id = ${organizationId}::uuid
          AND a.id = ANY(${requested}::uuid[])
          AND a.canonical_parent_id IS NOT NULL
      `
    );
  } catch (error) {
    log.warn("telemetry.enrichment_failed", {
      enrichmentKind: "document_parent_ids",
      errorClass: error instanceof Error ? error.name : "UnknownError",
      organizationId,
      requestedCount: requested.length,
    });
    return new Map();
  }
  const requestedIds = new Set(requested);
  const parents = new Map<string, string>();
  let invalidRowCount = 0;
  let unattributable = false;
  for (const row of rows) {
    const parsed = parentRowSchema.safeParse(row);
    if (parsed.success && requestedIds.has(parsed.data.artifactId)) {
      parents.set(parsed.data.artifactId, parsed.data.parentArtifactId);
      continue;
    }
    invalidRowCount += 1;
    const attributed = attributedRowSchema.safeParse(row);
    if (!(attributed.success && requestedIds.has(attributed.data.artifactId))) {
      unattributable = true;
    }
  }
  if (invalidRowCount > 0) {
    log.warn("telemetry.enrichment_failed", {
      enrichmentKind: "document_parent_ids",
      errorClass: "InvalidParentId",
      organizationId,
      invalidRowCount,
      requestedCount: requested.length,
    });
  }
  if (unattributable) {
    return new Map();
  }
  return parents;
}

const attributedRowSchema = z.object({ artifactId: z.string() });

const parentRowSchema = z
  .object({ artifactId: z.uuid(), parentArtifactId: z.uuid() })
  .refine((row) => row.artifactId !== row.parentArtifactId);
