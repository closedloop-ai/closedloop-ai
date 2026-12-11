import assert from "node:assert/strict";
import { test } from "vitest";
import { COHORT_AXIS_VALUES } from "../src/main/telemetry/attribution-metrics.js";
import { ACTIVITY_COVERAGE_AXIS_LABELS } from "../src/shared/diagnostics-contract.js";

test("ISS-6758: every cohort axis has a Diagnostics label", () => {
  const missing = COHORT_AXIS_VALUES.filter(
    (axis) => ACTIVITY_COVERAGE_AXIS_LABELS[axis] === undefined
  );
  assert.deepEqual(
    missing,
    [],
    `ACTIVITY_COVERAGE_AXIS_LABELS (src/shared/diagnostics-contract.ts) has no label for: ${missing.join(", ")}. Without one the Coverage tab renders the raw column name as a heading.`
  );
});

test("ISS-6758: no label survives an axis the metric module dropped", () => {
  const axes = new Set<string>(COHORT_AXIS_VALUES);
  const orphans = Object.keys(ACTIVITY_COVERAGE_AXIS_LABELS).filter(
    (key) => !axes.has(key)
  );
  assert.deepEqual(
    orphans,
    [],
    `ACTIVITY_COVERAGE_AXIS_LABELS labels axes that COHORT_AXIS_VALUES no longer carries: ${orphans.join(", ")}. Remove them, or the map stops describing the read.`
  );
});
