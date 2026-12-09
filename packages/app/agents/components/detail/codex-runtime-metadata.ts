import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { asRecord } from "@repo/lib/harness/type-guards";

export type CodexTokenUsageCounts = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
};

export type CodexRateLimitWindowView = {
  usedPercent: number | null;
  windowMinutes: number | null;
  resetsAtEpochSeconds: number | null;
};

export type CodexRuntimeMetadata = {
  modelContextWindow: number | null;
  latestTokenUsage: CodexTokenUsageCounts | null;
  contextWindowUtilizationPercent: number | null;
  rateLimits: {
    primary: CodexRateLimitWindowView | null;
    secondary: CodexRateLimitWindowView | null;
  } | null;
};

export function extractCodexRuntimeMetadata(
  metadata: AgentSessionDetail["metadata"]
): CodexRuntimeMetadata | null {
  const blob = asRecord(metadata);
  if (!blob) {
    return null;
  }
  const modelContextWindow = optionalTokenCount(blob.modelContextWindow);
  const latestTokenUsage = latestCodexTokenCounts(blob.codexLastTokenUsage);
  const rateLimitsBlob = asRecord(blob.codexRateLimits);
  const primary = rateLimitsBlob
    ? readCodexRateLimitWindow(rateLimitsBlob.primary)
    : null;
  const secondary = rateLimitsBlob
    ? readCodexRateLimitWindow(rateLimitsBlob.secondary)
    : null;
  const rateLimits = primary || secondary ? { primary, secondary } : null;

  if (modelContextWindow === null && !latestTokenUsage && !rateLimits) {
    return null;
  }

  const contextWindowUtilizationPercent =
    modelContextWindow && modelContextWindow > 0 && latestTokenUsage
      ? clampPercentValue((latestTokenUsage.total / modelContextWindow) * 100)
      : null;

  return {
    modelContextWindow,
    latestTokenUsage,
    contextWindowUtilizationPercent,
    rateLimits,
  };
}

function optionalTokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;
}

function optionalPercent(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return null;
  }
  return clampPercentValue(value);
}

function clampPercentValue(value: number): number {
  if (value < 0) {
    return 0;
  }
  if (value > 100) {
    return 100;
  }
  return value;
}

function optionalFiniteNonNegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function readCodexTokenCounts(entry: unknown): CodexTokenUsageCounts | null {
  const usage = asRecord(asRecord(entry)?.lastTokenUsage);
  if (!usage) {
    return null;
  }
  const input = optionalTokenCount(usage.input) ?? 0;
  const output = optionalTokenCount(usage.output) ?? 0;
  const cacheRead = optionalTokenCount(usage.cacheRead) ?? 0;
  const cacheWrite = optionalTokenCount(usage.cacheWrite) ?? 0;
  const total = input + output + cacheRead + cacheWrite;
  if (total === 0) {
    return null;
  }
  return { input, output, cacheRead, cacheWrite, total };
}

function latestCodexTokenCounts(value: unknown): CodexTokenUsageCounts | null {
  if (!Array.isArray(value)) {
    return null;
  }
  for (let index = value.length - 1; index >= 0; index--) {
    const counts = readCodexTokenCounts(value[index]);
    if (counts) {
      return counts;
    }
  }
  return null;
}

function readCodexRateLimitWindow(
  value: unknown
): CodexRateLimitWindowView | null {
  const window = asRecord(value);
  if (!window) {
    return null;
  }
  const usedPercent = optionalPercent(window.used_percent);
  const windowMinutes = optionalFiniteNonNegative(window.window_minutes);
  const resetsAtEpochSeconds = optionalFiniteNonNegative(window.resets_at);
  if (
    usedPercent === null &&
    windowMinutes === null &&
    resetsAtEpochSeconds === null
  ) {
    return null;
  }
  return { usedPercent, windowMinutes, resetsAtEpochSeconds };
}
