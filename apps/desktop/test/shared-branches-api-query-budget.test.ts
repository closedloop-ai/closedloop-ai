import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { getSharedBranchAnalytics } from "../src/main/branch/branch-analytics-read.js";
import {
  type BranchSyncSource,
  getSharedBranchesServerPage,
} from "../src/main/branch/shared-branches-api.js";
import { BRANCH_COST_SLICES_SQL_TAG } from "../src/main/database/branch-cost-window-reads.js";
import { link, makeSource } from "./shared-branches-test-helpers.js";

const ROW_CEILING_PATTERN = /\bLIMIT\s+(?!1\b)\d+/i;

describe("Branches read canonical query budget", () => {
  test("the server page reads each list input once and no analytics evidence", async () => {
    const { labels, canonicalActivityParameters } = await recordReads(
      getSharedBranchesServerPage
    );

    assert.equal(labels.length, 6);
    assert.equal(count(labels, isCanonicalActivity), 1);
    assert.deepEqual(canonicalActivityParameters, ["acme/web", "a"]);
    assert.deepEqual(listInputReadCounts(labels), LIST_INPUTS_READ_ONCE);
    assert.equal(
      count(labels, (label) => label.includes("GROUP BY l.repo_full_name")),
      1
    );
    assert.equal(count(labels, isCostSlices), 0);
    assert.equal(count(labels, isUsageTokens), 0);
    assert.equal(count(labels, isRawMetricEvents), 0);
    assert.equal(count(labels, isLifecycle), 0);
  });

  test("the analytics read reads each bounded evidence input once", async () => {
    const { labels, canonicalActivityParameters } = await recordReads(
      getSharedBranchAnalytics
    );

    assert.equal(labels.length, 10);
    assert.equal(count(labels, isCostSlices), 1);
    assert.equal(count(labels, isCanonicalActivity), 1);
    assert.deepEqual(canonicalActivityParameters, ["acme/web", "a"]);
    assert.deepEqual(listInputReadCounts(labels), LIST_INPUTS_READ_ONCE);
    assert.equal(count(labels, isUsageTokens), 1);
    assert.equal(count(labels, isRawMetricEvents), 0);
    assert.equal(count(labels, isEvidenceWithWindowSums), 1);
    const segmentReads = labels.filter((label) =>
      label.includes("FROM session_activity_segments")
    );
    assert.equal(segmentReads.length, 1);
    assert.doesNotMatch(segmentReads[0], ROW_CEILING_PATTERN);
    assert.equal(count(labels, isLifecycle), 1);
    const lifecycleRead = labels.find(isLifecycle);
    assert.ok(lifecycleRead);
    assert.doesNotMatch(lifecycleRead, ROW_CEILING_PATTERN);
  });
});

async function recordReads(
  read: (source: BranchSyncSource) => Promise<unknown>
): Promise<{
  labels: string[];
  canonicalActivityParameters: readonly unknown[] | undefined;
}> {
  const labels: string[] = [];
  let canonicalActivityParameters: readonly unknown[] | undefined;
  const source = makeSource(
    { links: [link({ branch_name: "a", session_id: "s1" })] },
    (label, parameters) => {
      labels.push(label);
      if (isCanonicalActivity(label)) {
        canonicalActivityParameters = parameters;
      }
    }
  );
  await read(source);
  return { labels, canonicalActivityParameters };
}

function listInputReadCounts(labels: readonly string[]) {
  return {
    links: count(labels, (label) => label.includes("latest_push_observed_at")),
    pullRequests: count(
      labels,
      (label) => label.includes("FROM pull_requests") && !isLifecycle(label)
    ),
    commits: count(
      labels,
      (label) => label.includes("kind = 'commit'") && !isLifecycle(label)
    ),
  };
}

const LIST_INPUTS_READ_ONCE = { links: 1, pullRequests: 1, commits: 1 };
function count(
  labels: readonly string[],
  matches: (label: string) => boolean
): number {
  return labels.filter(matches).length;
}

function isCanonicalActivity(label: string): boolean {
  return label === "canonicalActivity";
}

function isCostSlices(label: string): boolean {
  return label.includes(BRANCH_COST_SLICES_SQL_TAG);
}

function isUsageTokens(label: string): boolean {
  return label === "usageTokens";
}

function isRawMetricEvents(label: string): boolean {
  return (
    label.includes("FROM token_events") &&
    !label.includes("canonical_outside_events AS") &&
    !isCostSlices(label)
  );
}

function isEvidenceWithWindowSums(label: string): boolean {
  return (
    label.includes("canonical_outside_events AS") &&
    label.includes(WINDOW_SUMS_CTE)
  );
}

function isLifecycle(label: string): boolean {
  return label.includes("pr_branch AS (");
}

const WINDOW_SUMS_CTE = "window_sums AS";
