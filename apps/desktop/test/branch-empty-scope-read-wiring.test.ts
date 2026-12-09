import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { getSharedBranchAnalytics } from "../src/main/branch/branch-analytics-read.js";
import {
  type BranchSyncSource,
  getSharedBranches,
  getSharedBranchesServerPage,
  getSharedBranchUsage,
} from "../src/main/branch/shared-branches-api.js";
import type { BranchCanonicalActivityReadRequest } from "../src/main/database/branch-activity-read.js";
import type { BranchMetricEventEvidenceRequest } from "../src/main/database/branch-metric-event-provenance.js";
import {
  type CannedRows,
  link,
  makeSource,
} from "./shared-branches-test-helpers.js";

function recordingSource(rows: CannedRows): {
  source: BranchSyncSource;
  activityCalls: BranchCanonicalActivityReadRequest[];
  evidenceCalls: BranchMetricEventEvidenceRequest[];
} {
  const base = makeSource(rows);
  const activityCalls: BranchCanonicalActivityReadRequest[] = [];
  const evidenceCalls: BranchMetricEventEvidenceRequest[] = [];
  const source: BranchSyncSource = {
    ...base,
    readBranchCanonicalActivityRows: (request) => {
      activityCalls.push(request);
      return base.readBranchCanonicalActivityRows(request);
    },
    readBranchMetricEventEvidence: (request) => {
      evidenceCalls.push(request);
      return base.readBranchMetricEventEvidence(request);
    },
  };
  return { source, activityCalls, evidenceCalls };
}

const EMPTY_CORPUS: CannedRows = { links: [] };

const ONE_BRANCH_CORPUS: CannedRows = {
  links: [link({ branch_name: "main", session_id: "s1" })],
};

const NO_CALLS = "an empty cohort must not reach the bounded lane";

describe("Branch empty-scope reads — production wiring", () => {
  test("getSharedBranches does not call the activity facade for an empty cohort", async () => {
    const { source, activityCalls } = recordingSource(EMPTY_CORPUS);

    const result = await getSharedBranches(source);

    assert.deepEqual(result.items, []);
    assert.deepEqual(activityCalls, [], NO_CALLS);
  });

  test("getSharedBranchesServerPage does not call the activity facade for an empty cohort", async () => {
    const { source, activityCalls } = recordingSource(EMPTY_CORPUS);

    const result = await getSharedBranchesServerPage(source);

    assert.deepEqual(result.items, []);
    assert.deepEqual(activityCalls, [], NO_CALLS);
  });

  test("getSharedBranchAnalytics does not call the activity facade for an empty cohort", async () => {
    const { source, activityCalls, evidenceCalls } =
      recordingSource(EMPTY_CORPUS);

    await getSharedBranchAnalytics(source);

    assert.deepEqual(activityCalls, [], NO_CALLS);
    assert.equal(evidenceCalls.length, 1);
    assert.equal(evidenceCalls[0]?.branchKeys, undefined);
  });

  test("getSharedBranchUsage does not call the activity facade for an empty cohort", async () => {
    const { source, activityCalls } = recordingSource(EMPTY_CORPUS);

    await getSharedBranchUsage(source);

    assert.deepEqual(activityCalls, [], NO_CALLS);
  });

  test("a NON-empty cohort still reaches both facades", async () => {
    const list = recordingSource(ONE_BRANCH_CORPUS);

    await getSharedBranchesServerPage(list.source);

    assert.equal(list.activityCalls.length, 1);
    assert.equal(list.activityCalls[0]?.branchKeys.length, 1);

    const analytics = recordingSource(ONE_BRANCH_CORPUS);

    await getSharedBranchAnalytics(analytics.source);

    assert.equal(analytics.activityCalls.length, 1);
    assert.equal(analytics.activityCalls[0]?.branchKeys.length, 1);
    assert.equal(analytics.evidenceCalls.length, 1);
  });
});
