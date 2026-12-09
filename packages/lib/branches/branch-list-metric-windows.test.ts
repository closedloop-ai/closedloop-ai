import { describe, expect, it } from "vitest";
import { resolveCanonicalBranchMetricWindows } from "./branch-list-metric-projection";
import {
  branchListMetricWindowEdges,
  branchListMetricWindowPlan,
} from "./branch-list-metric-windows";
import type { AdjacentBranchMetricWindows } from "./branch-metric-windows";

const NOW = new Date("2026-08-03T00:00:00.000Z");

describe("branchListMetricWindowEdges (ISS-14684)", () => {
  it("returns every bound of every window the List fold slices by", () => {
    const windows = resolveCanonicalBranchMetricWindows({
      startDate: "2026-07-27T00:00:00.000Z",
      endDate: "2026-08-03T00:00:00.000Z",
      now: NOW,
    });
    const plan = branchListMetricWindowPlan(windows);
    const edges = new Set(branchListMetricWindowEdges(windows));

    expect(plan.buckets.length).toBeGreaterThan(1);
    const sliced = [
      windows.current,
      windows.prior,
      windows.requested,
      ...plan.buckets,
    ];
    for (const window of sliced) {
      for (const bound of [window?.startAt, window?.endAt]) {
        if (typeof bound === "string") {
          expect(edges.has(bound)).toBe(true);
        }
      }
    }
  });

  it("covers a window added to the plan without naming it", () => {
    const windows = resolveCanonicalBranchMetricWindows({ now: NOW });
    const extra = {
      startAt: "2026-01-01T00:00:00.000Z",
      endAt: "2026-01-02T00:00:00.000Z",
    };
    const widened: AdjacentBranchMetricWindows = { ...windows };
    Object.assign(widened, { extra });

    expect(branchListMetricWindowEdges(widened)).toEqual(
      expect.arrayContaining([extra.startAt, extra.endAt])
    );
  });
});
