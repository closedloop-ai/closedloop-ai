import assert from "node:assert/strict";
import { BranchStatus } from "@repo/api/src/types/branch.js";
import { describe, test } from "vitest";
import { getSharedBranches } from "../src/main/branch/shared-branches-api.js";
import { link, makeSource } from "./shared-branches-test-helpers.js";

describe("getSharedBranches PR-lifecycle → status projection", () => {
  test("a PR with no stored lifecycle stays visible, unobserved, never fabricated as OPEN", async () => {
    const source = makeSource({
      links: [link({ branch_name: "feature/n" })],
      prs: [
        {
          repo_full_name: "acme/web",
          branch_name: "feature/n",
          pr_number: 11,
          pr_url: null,
          title: null,
          closed_at: null,
          observed_at: "2026-06-11T10:00:00.000Z",
        },
      ],
    });
    const [row] = (await getSharedBranches(source)).items;
    assert.equal(row.prNumber, 11);
    assert.equal(row.prState, null);
    assert.equal(row.status, BranchStatus.Draft);
  });
});
