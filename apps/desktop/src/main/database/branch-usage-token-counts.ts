import { clampStorageTokenCount } from "../cost/token-counts.js";
import { writePersistentLog } from "../logging/durable-log-sink.js";

type StoredUsageTokenCounts = {
  input_tokens: unknown;
  output_tokens: unknown;
  cache_read_tokens: unknown;
  cache_write_tokens: unknown;
};

export function branchUsageTokenCount(
  value: unknown,
  fieldName: string
): number {
  return branchUsageTokenCountResult(value, fieldName).value;
}

export function mapBranchUsageTokenCounts(
  row: StoredUsageTokenCounts,
  fieldPrefix: string
) {
  const input = branchUsageTokenCountResult(
    row.input_tokens,
    `${fieldPrefix}.input_tokens`
  );
  const output = branchUsageTokenCountResult(
    row.output_tokens,
    `${fieldPrefix}.output_tokens`
  );
  const cacheRead = branchUsageTokenCountResult(
    row.cache_read_tokens,
    `${fieldPrefix}.cache_read_tokens`
  );
  const cacheWrite = branchUsageTokenCountResult(
    row.cache_write_tokens,
    `${fieldPrefix}.cache_write_tokens`
  );
  const tokenCountsInvalid = [input, output, cacheRead, cacheWrite].some(
    (result) => result.clamped
  );
  return {
    inputTokens: input.value,
    outputTokens: output.value,
    cacheReadTokens: cacheRead.value,
    cacheWriteTokens: cacheWrite.value,
    ...(tokenCountsInvalid ? { tokenCountsInvalid: true as const } : {}),
  };
}

export function mapBranchUsageCacheWriteTiers(
  row: { cache_write_5m_tokens: unknown; cache_write_1h_tokens: unknown },
  fieldPrefix: string
) {
  return {
    cacheWrite5mTokens:
      row.cache_write_5m_tokens == null
        ? null
        : branchUsageTokenCount(
            row.cache_write_5m_tokens,
            `${fieldPrefix}.cache_write_5m_tokens`
          ),
    cacheWrite1hTokens:
      row.cache_write_1h_tokens == null
        ? null
        : branchUsageTokenCount(
            row.cache_write_1h_tokens,
            `${fieldPrefix}.cache_write_1h_tokens`
          ),
  };
}

function branchUsageTokenCountResult(value: unknown, fieldName: string) {
  const result = clampStorageTokenCount(value, fieldName);
  if (result.clamped) {
    writePersistentLog(
      "warn",
      "branch-reads",
      `Clamped invalid token count for ${fieldName} to 0 (raw=${String(value)}); degrading Branches display read instead of failing the view`
    );
  }
  return result;
}
