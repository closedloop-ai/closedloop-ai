import {
  addStorageTokenCounts,
  readStorageTokenCountAlias,
} from "../../cost/token-counts.js";
import type { NormalizedTokenCounts } from "../types.js";

const INPUT_ALIASES = [
  "input",
  "inputTokens",
  "input_tokens",
  "prompt_tokens",
  "tokens_input",
] as const;

const OUTPUT_ALIASES = [
  "output",
  "outputTokens",
  "output_tokens",
  "completion_tokens",
  "tokens_output",
] as const;

const REASONING_ALIASES = [
  "reasoning",
  "reasoningTokens",
  "reasoning_tokens",
  "tokens_reasoning",
] as const;

const CACHE_READ_ALIASES = [
  "cacheRead",
  "cache_read",
  "cacheReadTokens",
  "cache_read_tokens",
  "cached_input_tokens",
  "tokens_cache_read",
] as const;

const CACHE_WRITE_ALIASES = [
  "cacheWrite",
  "cache_write",
  "cacheWriteTokens",
  "cache_write_tokens",
  "cache_creation_input_tokens",
  "tokens_cache_creation",
  "tokens_cache_write",
] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function hasAnyKey(
  record: Record<string, unknown>,
  keys: readonly string[]
): boolean {
  return keys.some((key) => record[key] != null);
}

function readCacheLeg(
  raw: Record<string, unknown>,
  nestedCache: Record<string, unknown> | null,
  context: string,
  flatAliases: readonly string[],
  nestedKey: "read" | "write"
): number {
  if (hasAnyKey(raw, flatAliases)) {
    return readStorageTokenCountAlias(
      raw,
      `${context}.${nestedKey}`,
      flatAliases
    );
  }
  return nestedCache
    ? readStorageTokenCountAlias(nestedCache, `${context}.cache.${nestedKey}`, [
        nestedKey,
      ])
    : 0;
}

export function extractOpenCodeTokenCounts(
  raw: Record<string, unknown>,
  context: string
): NormalizedTokenCounts | null {
  const input = readStorageTokenCountAlias(
    raw,
    `${context}.input`,
    INPUT_ALIASES
  );
  const output = addStorageTokenCounts(
    readStorageTokenCountAlias(raw, `${context}.output`, OUTPUT_ALIASES),
    readStorageTokenCountAlias(raw, `${context}.reasoning`, REASONING_ALIASES),
    `${context}.output_with_reasoning`
  );
  const nestedCache = isObject(raw.cache) ? raw.cache : null;
  const cacheRead = readCacheLeg(
    raw,
    nestedCache,
    context,
    CACHE_READ_ALIASES,
    "read"
  );
  const cacheWrite = readCacheLeg(
    raw,
    nestedCache,
    context,
    CACHE_WRITE_ALIASES,
    "write"
  );
  if (input || output || cacheRead || cacheWrite) {
    return { input, output, cacheRead, cacheWrite };
  }
  return null;
}
