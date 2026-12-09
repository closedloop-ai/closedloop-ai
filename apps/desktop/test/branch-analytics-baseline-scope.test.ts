import assert from "node:assert/strict";
import type { BranchAnalytics, BranchKpi } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import { test } from "vitest";
import { projectBranchAnalytics } from "../src/main/branch/branch-analytics-projection.js";
import { makeBranchRowFixture as makeRow } from "./shared-branches-test-helpers.js";

const MEASURED_KPI_KEYS = [
  "medianPrSize",
  "mergeRate",
  "medianTimeToMergeMs",
  "activePrCount",
  "mergedCount",
  "leadTimeForChangeMs",
  "locPerDollar",
  "totalSpendUsd",
  "activeBranchCount",
] as const satisfies readonly (keyof BranchAnalytics)[];

test("desktop analytics emits no baseline without the scope it was measured over", () => {
  const analytics = projectBranchAnalytics([
    makeRow({
      id: "b1",
      prState: GitHubPRState.Merged,
      additions: 100,
      deletions: 20,
    }),
    makeRow({ id: "b2", prState: GitHubPRState.Open }),
  ]);

  for (const key of MEASURED_KPI_KEYS) {
    const kpi: BranchKpi = analytics[key];
    assert.equal(kpi.baseline30d, null, `${key}.baseline30d`);
    assert.equal(kpi.deltaPct, null, `${key}.deltaPct`);
    assert.equal(kpi.comparisonScope, undefined, `${key}.comparisonScope`);
  }
});
