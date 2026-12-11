import assert from "node:assert/strict";
import { BranchCloudHydrationStatus } from "@repo/api/src/types/branch";
import { test } from "vitest";
import { BranchDefaultEligibilityUnavailableError } from "../src/main/branch/branch-default-eligibility-diagnostic.js";
import {
  assertBranchDefaultEligibilityCoverageComplete,
  denominatorEligibleBranchKeys,
  eligibleBranchKeys,
  filterEligibleBranchRows,
  resolveBranchProductEligibilitySnapshot,
} from "../src/main/branch/shared-branches-default-eligibility.js";

const REPOSITORY = "acme/web";
const PUBLISHED_ROWS = [
  {
    repoFullName: REPOSITORY,
    branchName: "feature/one",
    sessionId: "s-1",
    hasLocalPublication: true,
  },
  {
    repoFullName: REPOSITORY,
    branchName: "feature/two",
    sessionId: "s-2",
    hasLocalPublication: true,
  },
  {
    repoFullName: REPOSITORY,
    branchName: "main",
    sessionId: "s-3",
    hasLocalPublication: true,
  },
];
const COMMIT_ONLY_ROW = {
  repoFullName: REPOSITORY,
  branchName: "feature/commit-only",
  sessionId: "s-4",
};
const ROWS = [...PUBLISHED_ROWS, COMMIT_ONLY_ROW];

test("the published branch corpus survives the eligibility gate", () => {
  const snapshot = resolveBranchProductEligibilitySnapshot(ROWS);

  assert.deepEqual(filterEligibleBranchRows(ROWS, snapshot), PUBLISHED_ROWS);
  assert.deepEqual(
    eligibleBranchKeys(ROWS, snapshot).map((row) => row.branchName),
    ["feature/one", "feature/two", "main"]
  );
  assert.equal(denominatorEligibleBranchKeys(snapshot).length, 3);

  assert.equal(snapshot.authoritative, false);
  assert.equal(snapshot.coverageComplete, false);
  assert.equal(snapshot.pullRequestCoverageComplete, false);
  assert.equal(
    snapshot.diagnostic?.status,
    BranchCloudHydrationStatus.NotConnected
  );
});

test("the publication gate still decides, because GitHub is not what decides it", () => {
  const snapshot = resolveBranchProductEligibilitySnapshot(ROWS);

  const survivors = filterEligibleBranchRows(ROWS, snapshot).map(
    (row) => row.branchName
  );
  assert.ok(survivors.includes("feature/one"));
  assert.equal(survivors.includes(COMMIT_ONLY_ROW.branchName), false);
  assert.equal(survivors.length, PUBLISHED_ROWS.length);
});

test("a cohort NUMBER is withheld from a non-empty read", () => {
  assert.throws(
    () =>
      assertBranchDefaultEligibilityCoverageComplete(
        resolveBranchProductEligibilitySnapshot(ROWS)
      ),
    BranchDefaultEligibilityUnavailableError
  );
});

test("an empty corpus is complete, so the withheld number above is not vacuous", () => {
  const snapshot = resolveBranchProductEligibilitySnapshot([]);

  assert.equal(snapshot.authoritative, true);
  assert.equal(snapshot.coverageComplete, true);
  assert.doesNotThrow(() =>
    assertBranchDefaultEligibilityCoverageComplete(snapshot)
  );
});
