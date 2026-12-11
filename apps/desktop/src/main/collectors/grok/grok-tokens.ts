import { GrokDefaultModel } from "@repo/lib/harness/synthetic-model-keys";
import type { NormalizedTokenCounts } from "../types.js";
import type { GrokUsageFile, GrokUsageRow } from "./grok-schemas.js";

export type GrokTokenResult = {
  tokensByModel: Record<string, NormalizedTokenCounts>;
  droppedModels: string[];
};

export function grokTokensByModel(
  usage: GrokUsageFile | null,
  fallbackModel: string | null
): GrokTokenResult {
  const tokensByModel: Record<string, NormalizedTokenCounts> =
    Object.create(null);
  const droppedModels: string[] = [];
  const session = usage?.session;
  if (!session) {
    return { tokensByModel, droppedModels };
  }
  const perModel = Object.entries(session.modelUsage ?? {});
  const rows: [string, GrokUsageRow][] =
    perModel.length > 0
      ? perModel
      : [
          [
            session.primaryModelId || fallbackModel || GrokDefaultModel,
            session,
          ],
        ];
  for (const [model, row] of rows) {
    const counts = toCanonicalCounts(row);
    if (counts === null) {
      droppedModels.push(model);
    } else if (
      counts.input ||
      counts.output ||
      counts.cacheRead ||
      counts.cacheWrite
    ) {
      tokensByModel[model] = counts;
    }
  }
  return { tokensByModel, droppedModels };
}

function toCanonicalCounts(row: GrokUsageRow): NormalizedTokenCounts | null {
  const inclusiveInput = row.inputTokens ?? 0;
  const cacheRead = row.cachedReadTokens ?? 0;
  const cacheWrite = row.cacheCreationTokens ?? 0;
  const freshInput = inclusiveInput - cacheRead - cacheWrite;
  if (freshInput < 0) {
    return null;
  }
  return {
    input: freshInput,
    output: row.outputTokens ?? 0,
    cacheRead,
    cacheWrite,
  };
}
