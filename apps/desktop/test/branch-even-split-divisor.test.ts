import assert from "node:assert/strict";
import { test } from "vitest";
import {
  getSharedBranches,
  getSharedBranchesServerPage,
} from "../src/main/branch/shared-branches-api.js";
import { link, makeSource } from "./shared-branches-test-helpers.js";

test("the standalone list and the server-page list publish the SAME divisor map", async () => {
  const rows = {
    links: [
      link({ branch_name: "a", session_id: "s1" }),
      link({ branch_name: "b", session_id: "s1" }),
    ],
    branchCounts: [{ session_id: "s1", branch_count: 2 }],
  };

  const serverPage = await getSharedBranchesServerPage(makeSource(rows));
  const standalone = await getSharedBranches(makeSource(rows));

  assert.deepEqual(
    standalone.sessionBranchCount,
    serverPage.sessionBranchCount
  );
  assert.equal(Object.values(standalone.sessionBranchCount ?? {})[0], 2);
});

test("the divisor counts a hidden default branch the display projection drops", async () => {
  const rows = {
    links: [link({ branch_name: "feature/x", session_id: "s1" })],
    branchCounts: [{ session_id: "s1", branch_count: 2 }],
  };

  const standalone = await getSharedBranches(makeSource(rows));

  assert.equal(standalone.items.length, 1);
  assert.equal(standalone.items[0]?.branchName, "feature/x");
  assert.deepEqual(standalone.sessionBranchCount, { s1: 2 });
});

test("the divisor map is scoped to the sessions the RETURNED page references", async () => {
  const rows = {
    links: [
      link({ branch_name: "a", session_id: "s1" }),
      link({ branch_name: "b", session_id: "s2" }),
    ],
    branchCounts: [{ session_id: "s1", branch_count: 3 }],
  };

  const page = await getSharedBranches(makeSource(rows), { limit: 1 });

  assert.equal(page.items.length, 1);
  assert.equal(page.total, 2);
  assert.deepEqual(page.sessionBranchCount, { s1: 3 });
});
