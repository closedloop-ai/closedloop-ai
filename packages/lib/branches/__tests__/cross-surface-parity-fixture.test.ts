import { describe, expect, it } from "vitest";
import { MERGED_TRACE_IDLE_THRESHOLD_MS } from "../merged-trace";
import {
  CROSS_SURFACE_IDLE_THRESHOLD_MS,
  CROSS_SURFACE_SESSIONS,
  computeExpectedBranchRollup,
  computeExpectedMergedTrace,
  paritySessionUsageSortKey,
} from "./cross-surface-parity-fixture";

const T_ALPHA = Date.parse("2026-06-15T10:00:00.000Z");
const T_BETA = Date.parse("2026-06-15T10:05:00.000Z");
const T_GAMMA = Date.parse("2026-06-15T10:40:00.000Z");

describe("cross-surface-parity-fixture (SSOT)", () => {
  it("idle threshold is the merged-trace kernel constant, not a copy", () => {
    expect(CROSS_SURFACE_IDLE_THRESHOLD_MS).toBe(
      MERGED_TRACE_IDLE_THRESHOLD_MS
    );
    expect(CROSS_SURFACE_IDLE_THRESHOLD_MS).toBe(120_000);
  });

  it("computeExpectedBranchRollup sums usage across both users (hand-computed)", () => {
    expect(computeExpectedBranchRollup()).toEqual({
      sessionCount: 3,
      inputTokens: 160,
      outputTokens: 300,
      cacheReadTokens: 420,
      cacheWriteTokens: 50,
      estimatedCostUsd: 0.875,
      perSession: [
        {
          inputTokens: 100,
          outputTokens: 200,
          cacheReadTokens: 300,
          cacheWriteTokens: 40,
          estimatedCostUsd: 0.5,
        },
        {
          inputTokens: 50,
          outputTokens: 80,
          cacheReadTokens: 120,
          cacheWriteTokens: 10,
          estimatedCostUsd: 0.25,
        },
        {
          inputTokens: 10,
          outputTokens: 20,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          estimatedCostUsd: 0.25,
        },
      ],
    });
  });

  it("per-session multiset is order-independent via the sort key", () => {
    const { perSession } = computeExpectedBranchRollup();
    const forward = perSession.map(paritySessionUsageSortKey).sort();
    const reversed = [...perSession]
      .reverse()
      .map(paritySessionUsageSortKey)
      .sort();
    expect(forward).toEqual(reversed);
    expect(new Set(forward).size).toBe(3);
  });

  it("computeExpectedMergedTrace pins ordering + idle synthesis (hand-computed)", () => {
    expect(computeExpectedMergedTrace()).toEqual([
      { type: "sessionstart", tMs: T_ALPHA, gapMs: null },
      { type: "idle", tMs: T_ALPHA, gapMs: 300_000 },
      { type: "sessionstart", tMs: T_BETA, gapMs: null },
      { type: "idle", tMs: T_BETA, gapMs: 2_100_000 },
      { type: "sessionstart", tMs: T_GAMMA, gapMs: null },
    ]);
  });

  it("sessionstart instants are strictly ascending (mis-order would fail)", () => {
    const starts = computeExpectedMergedTrace()
      .filter((item) => item.type === "sessionstart")
      .map((item) => item.tMs);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(starts).toEqual([T_ALPHA, T_BETA, T_GAMMA]);
  });

  it("scenario shape the tests rely on holds (2 users, one multi-branch session, all priced)", () => {
    expect(CROSS_SURFACE_SESSIONS).toHaveLength(3);
    expect(new Set(CROSS_SURFACE_SESSIONS.map((s) => s.userId)).size).toBe(2);
    expect(
      CROSS_SURFACE_SESSIONS.filter((s) => (s.branchCount ?? 1) > 1)
    ).toHaveLength(1);
    expect(
      CROSS_SURFACE_SESSIONS.every((s) => s.usage.estimatedCostUsd > 0)
    ).toBe(true);
  });
});
