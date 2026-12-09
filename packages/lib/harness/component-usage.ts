import { addStorageTokenCounts } from "./token-counts";
import type {
  CacheWriteTtl,
  NormalizedComponentUsage,
  NormalizedTokenCounts,
  NormalizedTokenRecord,
  NormalizedTokenSeriesTruncation,
} from "./types";
import { accumulateCacheWriteTtl } from "./usage-dedup";

export function foldComponentUsage(
  tokensByModel: Readonly<Record<string, NormalizedTokenCounts>>
): NormalizedComponentUsage | undefined {
  const models = Object.keys(tokensByModel);
  if (models.length === 0) {
    return undefined;
  }
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  const ttlCarrier: { cacheWriteTtl?: CacheWriteTtl } = {};
  for (const model of models) {
    const counts = tokensByModel[model];
    inputTokens = addStorageTokenCounts(inputTokens, counts.input, "input");
    outputTokens = addStorageTokenCounts(outputTokens, counts.output, "output");
    cacheReadTokens = addStorageTokenCounts(
      cacheReadTokens,
      counts.cacheRead,
      "cacheRead"
    );
    cacheWriteTokens = addStorageTokenCounts(
      cacheWriteTokens,
      counts.cacheWrite,
      "cacheWrite"
    );
    if (counts.cacheWriteTtl) {
      accumulateCacheWriteTtl(ttlCarrier, counts.cacheWriteTtl);
    }
  }
  return {
    model: models.length === 1 ? models[0] : null,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    ...(ttlCarrier.cacheWriteTtl
      ? { cacheWriteTtl: ttlCarrier.cacheWriteTtl }
      : {}),
  };
}

export function foldSubagentComponentUsage(
  tokenSeries: readonly NormalizedTokenRecord[] | undefined,
  truncation?: NormalizedTokenSeriesTruncation
): Map<string, NormalizedComponentUsage> {
  return foldSubagentTokenRecords(
    groupSubagentTokenRecords(tokenSeries, truncation)
  );
}

export function groupSubagentTokenRecords(
  tokenSeries: readonly NormalizedTokenRecord[] | undefined,
  truncation?: NormalizedTokenSeriesTruncation
): Map<string, NormalizedTokenRecord[]> {
  if (truncation) {
    return new Map();
  }
  const recordsBySubagent = new Map<string, NormalizedTokenRecord[]>();
  for (const record of tokenSeries ?? []) {
    const subagentId = record.subagentId;
    if (subagentId === undefined || subagentId.length === 0) {
      continue;
    }
    let records = recordsBySubagent.get(subagentId);
    if (records === undefined) {
      records = [];
      recordsBySubagent.set(subagentId, records);
    }
    records.push(record);
  }
  return recordsBySubagent;
}

export function foldSubagentTokenRecords(
  recordsBySubagent: ReadonlyMap<string, readonly NormalizedTokenRecord[]>
): Map<string, NormalizedComponentUsage> {
  const usageBySubagent = new Map<string, NormalizedComponentUsage>();
  for (const [subagentId, records] of recordsBySubagent) {
    const usage = foldTokenRecords(records);
    if (usage) {
      usageBySubagent.set(subagentId, usage);
    }
  }
  return usageBySubagent;
}

export function foldTokenRecords(
  records: readonly NormalizedTokenRecord[]
): NormalizedComponentUsage | undefined {
  const byModel = new Map<string, NormalizedTokenCounts>();
  for (const record of records) {
    let counts = byModel.get(record.model);
    if (counts === undefined) {
      counts = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
      byModel.set(record.model, counts);
    }
    counts.input = addStorageTokenCounts(counts.input, record.input, "input");
    counts.output = addStorageTokenCounts(
      counts.output,
      record.output,
      "output"
    );
    counts.cacheRead = addStorageTokenCounts(
      counts.cacheRead,
      record.cacheRead,
      "cacheRead"
    );
    counts.cacheWrite = addStorageTokenCounts(
      counts.cacheWrite,
      record.cacheWrite,
      "cacheWrite"
    );
    if (record.cacheWriteTtl) {
      accumulateCacheWriteTtl(counts, record.cacheWriteTtl);
    }
  }
  return foldComponentUsage(Object.fromEntries(byModel));
}
