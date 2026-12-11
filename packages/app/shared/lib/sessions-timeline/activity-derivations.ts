import type { MergedTraceItem } from "@repo/api/src/types/branch-trace";
import { mergedTraceItemEndMs } from "@repo/lib/branches/merged-trace";

const DEFAULT_IDLE_THRESHOLD_MS = 120_000;

export function locPerDollar(args: {
  churn: number | null;
  totalCostUsd: number | null;
}): number | null {
  const { churn, totalCostUsd } = args;
  if (churn == null || totalCostUsd == null || totalCostUsd === 0) {
    return null;
  }
  return churn / totalCostUsd;
}

export function activeIdleSpans(
  items: MergedTraceItem[],
  options?: { idleThresholdMs?: number }
): {
  activeMs: number;
  idleMs: number;
  idleSpans: { startT: string; endT: string; gapMs: number }[];
} {
  const threshold = options?.idleThresholdMs ?? DEFAULT_IDLE_THRESHOLD_MS;
  const stamped = stampedTraceInstants(items);
  const first = stamped[0];
  if (!first) {
    return { activeMs: 0, idleMs: 0, idleSpans: [] };
  }

  let activeMs = 0;
  let idleMs = 0;
  const idleSpans: { startT: string; endT: string; gapMs: number }[] = [];
  let cursorMs = mergedTraceItemEndMs(first.item, first.ms);
  activeMs += cursorMs - first.ms;

  for (let i = 1; i < stamped.length; i += 1) {
    const entry = stamped[i];
    if (entry.ms > cursorMs) {
      const gapMs = entry.ms - cursorMs;
      if (gapMs >= threshold) {
        idleMs += gapMs;
        idleSpans.push({
          startT: new Date(cursorMs).toISOString(),
          endT: entry.t,
          gapMs,
        });
      } else {
        activeMs += gapMs;
      }
      cursorMs = entry.ms;
    }
    const endMs = mergedTraceItemEndMs(entry.item, entry.ms);
    if (endMs > cursorMs) {
      activeMs += endMs - cursorMs;
      cursorMs = endMs;
    }
  }
  return { activeMs, idleMs, idleSpans };
}

function stampedTraceInstants(
  items: MergedTraceItem[]
): { item: MergedTraceItem; t: string; ms: number }[] {
  const stamped: { item: MergedTraceItem; t: string; ms: number }[] = [];
  for (const item of items) {
    if (item.type === "idle" || !("t" in item)) {
      continue;
    }
    const ms = Date.parse(item.t);
    if (!Number.isNaN(ms)) {
      stamped.push({ item, t: item.t, ms });
    }
  }
  return stamped.sort((a, b) => a.ms - b.ms);
}
