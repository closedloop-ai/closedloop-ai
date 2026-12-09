import assert from "node:assert/strict";
import type { BranchListResponse } from "@repo/api/src/types/branch";
import { BranchListCapability } from "@repo/api/src/types/branch-list-contract";
import { describe, test } from "vitest";
import { getSharedBranchAnalytics } from "../src/main/branch/branch-analytics-read.js";
import { getSharedBranchesServerPage } from "../src/main/branch/shared-branches-api.js";
import {
  emptySharedBranchesAnalytics,
  SHARED_BRANCHES_SOURCE_ERROR_CODE,
} from "../src/shared/shared-branches-contract.js";
import {
  makeSource,
  SQL_SECRET,
  throwingSource,
} from "./shared-branches-test-helpers.js";

describe("Branches screen reads (ISS-14253: server page + standalone analytics)", () => {
  test("returns an empty server page and empty analytics for a missing source", async () => {
    assert.deepEqual(
      serverPageShape(await getSharedBranchesServerPage(null)),
      EMPTY_SERVER_PAGE_SHAPE
    );
    assert.deepEqual(
      await getSharedBranchAnalytics(null),
      emptySharedBranchesAnalytics()
    );
  });

  test("contributor cloud filter returns an empty server page and empty analytics without touching the source", async () => {
    let queried = false;
    const source = makeSource({}, () => {
      queried = true;
    });

    assert.deepEqual(
      serverPageShape(
        await getSharedBranchesServerPage(source, { contributorUserId: "u1" })
      ),
      EMPTY_SERVER_PAGE_SHAPE
    );
    assert.deepEqual(
      await getSharedBranchAnalytics(source, { contributorUserId: "u1" }),
      emptySharedBranchesAnalytics()
    );
    assert.equal(queried, false);
  });

  test("a read failure rethrows a sanitized, code-only error (no SQL leak)", async () => {
    await assert.rejects(
      getSharedBranchesServerPage(throwingSource),
      (err: Error) => {
        assert.equal(err.message, SHARED_BRANCHES_SOURCE_ERROR_CODE);
        assert.doesNotMatch(err.message, SQL_SECRET);
        return true;
      }
    );
  });
});

function serverPageShape(response: BranchListResponse) {
  return {
    items: response.items,
    total: response.total,
    capability: response.pageInfo?.capability,
    offset: response.pageInfo?.offset,
    hasFacets: response.facets !== undefined,
  };
}

const EMPTY_SERVER_PAGE_SHAPE = {
  items: [],
  total: 0,
  capability: BranchListCapability.ServerPaginationV1,
  offset: 0,
  hasFacets: true,
};
