import { asRecord } from "../parser-utils";
import { InvalidTokenCountError, readStorageTokenCount } from "../token-counts";
import type { NormalizedTokenCounts } from "../types";
import {
  readRawCacheWriteTtl,
  recordUsageLine,
  type UsageDedupEntry,
} from "../usage-dedup";
import { SYNTHETIC_MODEL } from "./parse-claude-accumulator";
import { deriveSidechainSubagentId } from "./parse-claude-subagents";

export function parseJsonValue(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function tokenCount(value: unknown, fieldName: string): number {
  return readStorageTokenCount(value, fieldName);
}

export function readClaudeUsageCounts(
  usage: Record<string, unknown>
): NormalizedTokenCounts | null {
  try {
    return {
      input: tokenCount(usage.input_tokens, "input_tokens"),
      output: tokenCount(usage.output_tokens, "output_tokens"),
      cacheRead: tokenCount(
        usage.cache_read_input_tokens,
        "cache_read_input_tokens"
      ),
      cacheWrite: tokenCount(
        usage.cache_creation_input_tokens,
        "cache_creation_input_tokens"
      ),
    };
  } catch (error) {
    if (error instanceof InvalidTokenCountError) {
      return null;
    }
    throw error;
  }
}

export function extractDedupedUsage(
  entries: Array<{ entry: Record<string, unknown>; iso: string | null }>,
  subagentIdOverride?: string
): Map<string, UsageDedupEntry> {
  const dedupMap = new Map<string, UsageDedupEntry>();
  for (const { entry, iso } of entries) {
    const msg = asRecord(entry.message);
    const msgModel = typeof msg.model === "string" ? msg.model : null;
    if (!msgModel || msgModel === SYNTHETIC_MODEL || !msg.usage) {
      continue;
    }
    const usage = asRecord(msg.usage);
    const messageId =
      typeof msg.id === "string" && msg.id.length > 0 ? msg.id : null;
    const requestId =
      typeof entry.requestId === "string" && entry.requestId.length > 0
        ? entry.requestId
        : null;
    const counts = readClaudeUsageCounts(usage);
    if (!counts) {
      continue;
    }
    const cacheWriteTtlRaw = readRawCacheWriteTtl(usage.cache_creation);
    const subagentId = subagentIdOverride ?? deriveSidechainSubagentId(entry);
    recordUsageLine(dedupMap, {
      messageId,
      lineUuid: entry.uuid,
      requestId,
      timestamp: iso ?? "",
      rawTimestamp: entry.timestamp,
      model: msgModel,
      input: counts.input,
      output: counts.output,
      cacheRead: counts.cacheRead,
      cacheWrite: counts.cacheWrite,
      ...(cacheWriteTtlRaw ? { cacheWriteTtlRaw } : {}),
      ...(subagentId === undefined ? {} : { subagentId }),
    });
  }
  return dedupMap;
}
