import assert from "node:assert/strict";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListCapability,
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
  isBranchListServerPageSize,
} from "@repo/api/src/types/branch-list-contract.js";
import { parseBranchServerPageResponse } from "@repo/app/branches/data-source/branch-server-page-response";
import { describe, test } from "vitest";
import { ZodError } from "zod";
import { getSharedBranchAnalytics } from "../src/main/branch/branch-analytics-read.js";
import { getSharedBranchesServerPage } from "../src/main/branch/shared-branches-api.js";
import type { BranchListSnapshot } from "../src/main/database/branch-list-snapshot-read.js";
import { readLocalBranchLinkRows } from "../src/main/database/branch-reads.js";
import { SHARED_BRANCHES_SOURCE_ERROR_CODE } from "../src/shared/shared-branches-contract.js";
import { link, makeSource } from "./shared-branches-test-helpers.js";

const OUT_OF_LADDER_LIMIT = 7;

describe("Desktop shared Branches server page", () => {
  test("returns one repaired 20-row page with compact exact facets", async () => {
    const links = Array.from({ length: 47 }, (_, index) =>
      link({
        branch_name: `feature-${String(index).padStart(2, "0")}`,
        session_id: `session-${index}`,
      })
    );
    const result = await getSharedBranchesServerPage(makeSource({ links }), {
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 60,
      sortKey: BranchListSortKey.Name,
      sortDir: BranchListSortDirection.Asc,
    });

    assert.equal(result.total, 47);
    assert.equal(result.items.length, 7);
    assert.equal(
      result.pageInfo?.capability,
      BranchListCapability.ServerPaginationV1
    );
    assert.equal(result.pageInfo?.requestedOffset, 60);
    assert.equal(result.pageInfo?.offset, 40);
    assert.equal(result.facets?.names.options.length, 47);
    assert.equal(result.facets?.repositories.options.length, 1);
    assert.equal(result.lastActiveCohort?.total, 47);
    assert.equal(result.lastActiveCohort?.evaluationNow, result.pageInfo?.now);
    assert.doesNotThrow(() => parseBranchServerPageResponse(result));
  });

  test("with no source, an out-of-ladder limit rejects as the sourced read does and a valid request is an empty page", async () => {
    assert.equal(isBranchListServerPageSize(OUT_OF_LADDER_LIMIT), false);
    const invalid = {
      pageMode: BranchListPageMode.Server,
      limit: OUT_OF_LADDER_LIMIT,
      offset: 0,
    };

    const withSource = await rejectionOf(
      getSharedBranchesServerPage(
        makeSource({ links: [link({ branch_name: "a" })] }),
        invalid
      )
    );
    const withoutSource = await rejectionOf(
      getSharedBranchesServerPage(null, invalid)
    );

    assert.ok(withSource instanceof Error);
    assert.equal(withSource.message, SHARED_BRANCHES_SOURCE_ERROR_CODE);
    assert.ok(withSource.cause instanceof ZodError);
    assert.ok(withoutSource instanceof Error);
    assert.equal(withoutSource.constructor, withSource.constructor);
    assert.equal(withoutSource.message, withSource.message);
    assert.ok(withoutSource.cause instanceof ZodError);

    const empty = await getSharedBranchesServerPage(null, {
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
    });
    assert.deepEqual(empty.items, []);
    assert.equal(empty.total, 0);
    assert.equal(
      empty.pageInfo?.capability,
      BranchListCapability.ServerPaginationV1
    );
    assert.equal(empty.pageInfo?.limit, BRANCH_LIST_SERVER_PAGE_SIZE);
    assert.equal(empty.pageInfo?.offset, 0);
  });

  test("scopes analytics to the facet-filtered branches the page serves", async () => {
    const source = makeSource({
      links: [
        link({ branch_name: "facet-kept", session_id: "facet-session-kept" }),
        link({
          branch_name: "facet-dropped",
          session_id: "facet-session-dropped",
        }),
      ],
    });
    const request = {
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
      sortKey: BranchListSortKey.Name,
      sortDir: BranchListSortDirection.Asc,
    };

    const filtered = await getSharedBranchesServerPage(source, {
      ...request,
      names: ["facet-kept"],
    });
    const filteredAnalytics = await getSharedBranchAnalytics(source, {
      pageMode: BranchListPageMode.Server,
      names: ["facet-kept"],
    });
    const unfilteredAnalytics = await getSharedBranchAnalytics(source, {
      pageMode: BranchListPageMode.Server,
    });

    assert.deepEqual(
      filtered.items.map((item) => item.branchName),
      ["facet-kept"]
    );
    assert.equal(filteredAnalytics.activeBranchCount.value, 1);
    assert.equal(unfilteredAnalytics.activeBranchCount.value, 2);
  });

  test("pins production rows, totals, facets, maps, and repair to one membership snapshot", async () => {
    const source = makeSource({
      links: Array.from({ length: 21 }, (_, index) =>
        link({
          branch_name: `snapshot-${String(index).padStart(2, "0")}`,
          session_id: `snapshot-session-${index}`,
        })
      ),
    });
    const initialRows = await readLocalBranchLinkRows(source.prisma);
    let currentRows = initialRows;
    const reached = deferred<void>();
    const release = deferred<void>();
    let firstRead = true;
    const readSnapshot = async (): Promise<BranchListSnapshot> => {
      const capturedRows = [...currentRows];
      if (firstRead) {
        firstRead = false;
        reached.resolve();
        await release.promise;
      }
      return snapshot(capturedRows);
    };
    const request = {
      pageMode: BranchListPageMode.Server,
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 20,
      sortKey: BranchListSortKey.Name,
      sortDir: BranchListSortDirection.Asc,
    } as const;

    const inFlightPromise = getSharedBranchesServerPage(
      source,
      request,
      readSnapshot
    );
    await reached.promise;
    currentRows = initialRows.slice(0, 20);
    release.resolve();
    const inFlight = await inFlightPromise;

    assert.equal(inFlight.total, 21);
    assert.equal(inFlight.items.length, 1);
    assert.equal(inFlight.pageInfo?.offset, 20);
    assert.equal(inFlight.facets?.names.options.length, 21);
    assert.equal(inFlight.lastActiveCohort?.total, 21);
    assert.equal(
      inFlight.lastActiveCohort?.evaluationNow,
      inFlight.pageInfo?.now
    );
    assert.deepEqual(inFlight.sessionBranchCount, {
      "snapshot-session-20": 1,
    });
    assert.doesNotThrow(() => parseBranchServerPageResponse(inFlight));

    const next = await getSharedBranchesServerPage(
      source,
      request,
      readSnapshot
    );
    assert.equal(next.total, 20);
    assert.equal(next.items.length, 20);
    assert.equal(next.pageInfo?.requestedOffset, 20);
    assert.equal(next.pageInfo?.offset, 0);
    assert.equal(next.facets?.names.options.length, 20);
    assert.equal(next.lastActiveCohort?.total, 20);
    assert.equal(Object.keys(next.sessionBranchCount ?? {}).length, 20);
  });
});

async function rejectionOf(work: Promise<unknown>): Promise<unknown> {
  return await work.then(
    () => null,
    (error: unknown) => error
  );
}

function snapshot(
  linkRows: BranchListSnapshot["linkRows"]
): BranchListSnapshot {
  return {
    linkRows,
    prRows: [],
    commitRows: [],
    tokenRows: [],
    activityRows: [],
    sessionBranchCountEntries: linkRows.map((row) => [row.sessionId, 1]),
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}
