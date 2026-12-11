import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { getSharedBranchAnalytics } from "../src/main/branch/branch-analytics-read.js";
import type { BranchSyncSource } from "../src/main/branch/shared-branches-api.js";
import { link, makeSource } from "./shared-branches-test-helpers.js";

const LIFECYCLE_SQL = "pr_branch AS (";
const REQUESTED_BRANCHES_CTE =
  "requested_branches(repo_full_name, branch_name) AS (";
const REQUESTED_BRANCHES_JOIN = "JOIN requested_branches rb";
const PAGE_KEY_PARAMETERS = [
  JSON.stringify([{ repoFullName: "acme/web", branchName: "main" }]),
];

type LifecycleRead = { sql: string; parameters: readonly unknown[] };

function recordLifecycleReads(
  links = [link({ branch_name: "main", session_id: "s1" })]
): {
  source: BranchSyncSource;
  lifecycleReads: LifecycleRead[];
} {
  const lifecycleReads: LifecycleRead[] = [];
  const source = makeSource({ links }, (sql, parameters) => {
    if (sql.includes(LIFECYCLE_SQL)) {
      lifecycleReads.push({ sql, parameters: parameters ?? [] });
    }
  });
  return { source, lifecycleReads };
}

function cohortScopeOf(lifecycleReads: readonly LifecycleRead[]): {
  readCount: number;
  hasRequestedBranchesCte: boolean;
  hasRequestedBranchesJoin: boolean;
  parameters: readonly unknown[];
} {
  const read = lifecycleReads[0];
  return {
    readCount: lifecycleReads.length,
    hasRequestedBranchesCte:
      read?.sql.includes(REQUESTED_BRANCHES_CTE) ?? false,
    hasRequestedBranchesJoin:
      read?.sql.includes(REQUESTED_BRANCHES_JOIN) ?? false,
    parameters: read?.parameters ?? [],
  };
}

const EXPECTED_SCOPE = {
  readCount: 1,
  hasRequestedBranchesCte: true,
  hasRequestedBranchesJoin: true,
  parameters: PAGE_KEY_PARAMETERS,
};

describe("Branch lifecycle-event read — per-request cohort scope (ISS-9862)", () => {
  test("getSharedBranchAnalytics passes the same eligible keys its activity read takes", async () => {
    const { source, lifecycleReads } = recordLifecycleReads();

    await getSharedBranchAnalytics(source);

    assert.deepEqual(cohortScopeOf(lifecycleReads), EXPECTED_SCOPE);
  });
});

const BIND_BUDGET_COHORT_SIZE = 600;

describe("Branch lifecycle-event read — cohort bind budget (ISS-9862)", () => {
  test("binds one json parameter for a cohort past the 999-variable floor", async () => {
    const { source, lifecycleReads } = recordLifecycleReads(
      Array.from({ length: BIND_BUDGET_COHORT_SIZE }, (_, index) =>
        link({ branch_name: `feature/${index}`, session_id: `s${index}` })
      )
    );

    await getSharedBranchAnalytics(source);

    assert.equal(lifecycleReads.length, 1);
    assert.equal(lifecycleReads[0]?.parameters.length, 1);
    assert.equal(lifecycleReads[0]?.sql.includes("(?, ?)"), false);
  });
});
