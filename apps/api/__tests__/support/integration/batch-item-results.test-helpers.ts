import type { BatchItemResult } from "@repo/api/src/types/batch-mutation-result";
import { withDb } from "@repo/database";

export function resultFor(
  results: ReadonlyMap<string, BatchItemResult>,
  id: string
): BatchItemResult {
  const result = results.get(id);
  if (!result) {
    throw new Error(`no per-item result for ${id}`);
  }
  return result;
}

export function readArtifactProjectId(
  id: string
): Promise<string | null | undefined> {
  return withDb(async (db) => {
    const row = await db.artifact.findUnique({
      where: { id },
      select: { projectId: true },
    });
    return row?.projectId;
  });
}
