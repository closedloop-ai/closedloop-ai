import assert from "node:assert/strict";
import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import { describe, test } from "vitest";
import {
  getSharedBranches,
  getSharedBranchesServerPage,
} from "../src/main/branch/shared-branches-api.js";
import {
  type CannedRows,
  link,
  makeSource,
} from "./shared-branches-test-helpers.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

describe("getSharedBranchesServerPage (FEA-3056 follow-up: no drift from the standalone list)", () => {
  test("the server page exactly matches the standalone server-mode list", async () => {
    const rows: CannedRows = {
      links: [
        link({ branch_name: "merged-branch", session_id: "s1" }),
        link({ branch_name: "open-branch", session_id: "s2" }),
      ],
      prs: [
        {
          repo_full_name: "acme/web",
          branch_name: "merged-branch",
          pr_number: 1,
          pr_url: null,
          title: null,
          state: "closed",
          merged_at: "2026-06-11T10:00:00.000Z",
          closed_at: "2026-06-11T10:00:00.000Z",
          observed_at: "2026-06-11T10:00:00.000Z",
        },
        {
          repo_full_name: "acme/web",
          branch_name: "open-branch",
          pr_number: 2,
          pr_url: null,
          title: null,
          state: "open",
          merged_at: null,
          closed_at: null,
          observed_at: "2026-06-10T10:00:00.000Z",
        },
      ],
    };
    const request = {
      endDate: "2026-07-01T00:00:00.000Z",
      pageMode: BranchListPageMode.Server,
    };
    nodeTestTimers.enable(["Date"], {
      now: new Date("2026-08-01T00:00:00.000Z"),
    });
    try {
      const serverPage = await getSharedBranchesServerPage(
        makeSource(rows),
        request
      );
      const list = await getSharedBranches(makeSource(rows), request);
      assert.equal(serverPage.items.length, 2);
      assert.deepEqual(serverPage, list);
    } finally {
      nodeTestTimers.reset();
    }
  });
});
