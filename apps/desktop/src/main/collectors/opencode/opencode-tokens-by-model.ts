import { OpencodeDefaultModel } from "@repo/lib/harness/synthetic-model-keys";
import {
  addStorageTokenCounts,
  readStorageTokenCount,
} from "../../cost/token-counts.js";
import type { NormalizedTokenCounts, NormalizedTokenRecord } from "../types.js";

function tokensByModelFromSeries(
  tokenSeries: readonly NormalizedTokenRecord[]
): Record<string, NormalizedTokenCounts> {
  const tokensByModel: Record<string, NormalizedTokenCounts> = {};
  if (tokenSeries.length === 0) {
    return tokensByModel;
  }
  const total: NormalizedTokenCounts = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    inferred: true,
  };
  for (const record of tokenSeries) {
    total.input += record.input;
    total.output += record.output;
    total.cacheRead += record.cacheRead;
    total.cacheWrite += record.cacheWrite;
  }
  if (total.input || total.output || total.cacheRead || total.cacheWrite) {
    tokensByModel[OpencodeDefaultModel] = total;
  }
  return tokensByModel;
}

export function buildTokensByModel(
  sessionRow: Record<string, unknown>,
  sessionModel: string | null,
  tokenSeries: readonly NormalizedTokenRecord[]
): Record<string, NormalizedTokenCounts> {
  const tokensByModel: Record<string, NormalizedTokenCounts> =
    Object.create(null);
  const tokenInput = readStorageTokenCount(
    sessionRow.tokens_input,
    "opencode.session.input"
  );
  const tokenOutput = readStorageTokenCount(
    sessionRow.tokens_output,
    "opencode.session.output"
  );
  const tokenReasoning = readStorageTokenCount(
    sessionRow.tokens_reasoning,
    "opencode.session.reasoning"
  );
  const tokenCacheRead = readStorageTokenCount(
    sessionRow.tokens_cache_read,
    "opencode.session.cache_read"
  );
  const tokenCacheWrite = readStorageTokenCount(
    sessionRow.tokens_cache_write,
    "opencode.session.cache_write"
  );
  if (
    tokenInput ||
    tokenOutput ||
    tokenReasoning ||
    tokenCacheRead ||
    tokenCacheWrite
  ) {
    const agent =
      typeof sessionRow.agent === "string" ? sessionRow.agent : null;
    const key = sessionModel || agent || OpencodeDefaultModel;
    tokensByModel[key] = {
      input: tokenInput,
      output: addStorageTokenCounts(
        tokenOutput,
        tokenReasoning,
        "opencode.session.output_with_reasoning"
      ),
      cacheRead: tokenCacheRead,
      cacheWrite: tokenCacheWrite,
    };
    return { ...tokensByModel };
  }
  return tokensByModelFromSeries(tokenSeries);
}
