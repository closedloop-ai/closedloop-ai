import {
  InvalidTokenCountError,
  readStorageTokenCountAlias,
  subtractStorageTokenCounts,
} from "../token-counts";
import { asRecord } from "../type-guards";
import type {
  NormalizedCodexTokenSnapshot,
  NormalizedTokenCountsBare,
} from "../types";
import type { Rec } from "./codex-accumulator";

export type CodexTokenTotals = {
  input: number;
  cached: number;
  output: number;
  reasoningOutput: number;
  cacheWrite: number;
  nonCachedInput: number;
};

export function readCodexTokenTotals(
  totals: Rec,
  context: string
): CodexTokenTotals {
  const input = readStorageTokenCountAlias(totals, `${context}.input`, [
    "input_tokens",
    "inputTokens",
  ]);
  const cached = readStorageTokenCountAlias(totals, `${context}.cache_read`, [
    "cached_input_tokens",
    "cachedInputTokens",
  ]);
  const output = readStorageTokenCountAlias(totals, `${context}.output`, [
    "output_tokens",
    "outputTokens",
  ]);
  const reasoningOutput = readStorageTokenCountAlias(
    totals,
    `${context}.reasoning_output`,
    ["reasoning_output_tokens", "reasoningOutputTokens"]
  );
  const cacheWrite = readStorageTokenCountAlias(
    totals,
    `${context}.cache_write`,
    [
      "cache_write_tokens",
      "cacheWriteTokens",
      "cache_creation_input_tokens",
      "cacheCreationInputTokens",
    ]
  );
  return {
    input,
    cached,
    output,
    reasoningOutput,
    cacheWrite,
    nonCachedInput: subtractStorageTokenCounts(
      input,
      cached,
      `${context}.non_cached_input`
    ),
  };
}

export type CodexTokenDeltas = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
};

export function computeTokenDeltas(
  current: CodexTokenTotals,
  previousTotals: Rec | null
): CodexTokenDeltas {
  if (!previousTotals) {
    return {
      input: current.nonCachedInput,
      output: current.output,
      cacheRead: current.cached,
      cacheWrite: current.cacheWrite,
    };
  }
  const previous = readCodexTokenTotals(previousTotals, "codex.previous");
  if (
    current.input < previous.input ||
    current.output < previous.output ||
    current.cached < previous.cached ||
    current.cacheWrite < previous.cacheWrite
  ) {
    return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  }
  return {
    input: subtractStorageTokenCounts(
      current.nonCachedInput,
      previous.nonCachedInput,
      "codex.delta_input"
    ),
    output: subtractStorageTokenCounts(
      current.output,
      previous.output,
      "codex.delta_output"
    ),
    cacheRead: subtractStorageTokenCounts(
      current.cached,
      previous.cached,
      "codex.delta_cache_read"
    ),
    cacheWrite: subtractStorageTokenCounts(
      current.cacheWrite,
      previous.cacheWrite,
      "codex.delta_cache_write"
    ),
  };
}

export function readCodexLastTokenSnapshot(
  info: Rec,
  model: string,
  iso: string | null,
  delta: CodexTokenDeltas
): NormalizedCodexTokenSnapshot | null {
  const last =
    asRecord(info.last_token_usage) ?? asRecord(info.lastTokenUsage) ?? null;
  if (!last) {
    return null;
  }
  let totals: CodexTokenTotals;
  try {
    totals = readCodexTokenTotals(last, "codex.last");
  } catch (error) {
    if (error instanceof InvalidTokenCountError) {
      return null;
    }
    throw error;
  }
  const lastTokenUsage: NormalizedTokenCountsBare = {
    input: totals.nonCachedInput,
    output: totals.output,
    cacheRead: totals.cached,
    cacheWrite: totals.cacheWrite,
  };
  return {
    timestamp: iso,
    model,
    lastTokenUsage,
    derivedDelta: delta,
    drifted: codexSnapshotDrifted(lastTokenUsage, delta),
  };
}

const CODEX_SNAPSHOT_DRIFT_TOLERANCE = 1;
function codexSnapshotDrifted(
  last: NormalizedTokenCountsBare,
  delta: CodexTokenDeltas
): boolean {
  return (
    Math.abs(last.input - delta.input) > CODEX_SNAPSHOT_DRIFT_TOLERANCE ||
    Math.abs(last.output - delta.output) > CODEX_SNAPSHOT_DRIFT_TOLERANCE ||
    Math.abs(last.cacheRead - delta.cacheRead) >
      CODEX_SNAPSHOT_DRIFT_TOLERANCE ||
    Math.abs(last.cacheWrite - delta.cacheWrite) >
      CODEX_SNAPSHOT_DRIFT_TOLERANCE
  );
}

export function codexUsageSnapshotIdentity(
  model: string | null,
  totals: CodexTokenTotals
): string {
  return [
    model ?? "",
    totals.nonCachedInput,
    totals.cached,
    totals.output,
    totals.cacheWrite,
  ].join(":");
}
