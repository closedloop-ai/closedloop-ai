import type { RateLimitSnapshot } from "../../shared/session-limits-channel.js";

export function narrowRateLimitPayload(
  value: unknown,
  extractUtilization: (v: Record<string, unknown>) => number | null,
  extractResetsAt: (v: Record<string, unknown>) => string | null
): RateLimitSnapshot | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const v = value as Record<string, unknown>;
  const utilization = extractUtilization(v);
  if (utilization === null) {
    return null;
  }
  return {
    utilization,
    resetsAt: extractResetsAt(v),
  };
}

export function epochSecondsToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const date = new Date(value * 1000);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString();
}
