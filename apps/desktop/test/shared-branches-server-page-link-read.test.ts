import assert from "node:assert/strict";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract.js";
import { describe, test } from "vitest";
import {
  type BranchSyncSource,
  getSharedBranchesServerPage,
} from "../src/main/branch/shared-branches-api.js";
import type { BranchListSnapshot } from "../src/main/database/branch-list-snapshot-read.js";
import { readLocalBranchLinkRows } from "../src/main/database/branch-reads.js";
import {
  link,
  makeSource,
  rawQueryClientOf,
} from "./shared-branches-test-helpers.js";

const SERVER_REQUEST = {
  pageMode: BranchListPageMode.Server,
  limit: BRANCH_LIST_SERVER_PAGE_SIZE,
  offset: 0,
  sortKey: BranchListSortKey.Name,
  sortDir: BranchListSortDirection.Asc,
} as const;

const LINK_ROW_READ_RE = /sal\.is_primary\s+AS is_primary/;

describe("Desktop Branches server page link reads (ISS-13644)", () => {
  test("hydrates the Wrote links once, inside the list snapshot", async () => {
    const links = branchLinks(["a", "b", "c"]);
    const snapshotRows = await readLocalBranchLinkRows(
      makeSource({ links }).prisma
    );
    const reads: string[] = [];
    let snapshotCalls = 0;

    const result = await getSharedBranchesServerPage(
      makeSource({ links }, (sql) => reads.push(sql)),
      SERVER_REQUEST,
      () => {
        snapshotCalls += 1;
        return Promise.resolve(snapshot(snapshotRows));
      }
    );

    assert.equal(snapshotCalls, 1);
    assert.equal(result.total, 3);
    assert.equal(linkReads(reads), 0);
  });

  test("the counter sees the source link read when no snapshot reader is supplied", async () => {
    const reads: string[] = [];

    const result = await getSharedBranchesServerPage(
      makeSource({ links: branchLinks(["a", "b"]) }, (sql) => reads.push(sql)),
      SERVER_REQUEST
    );

    assert.equal(result.total, 2);
    assert.equal(linkReads(reads), 1);
  });

  test("the snapshot's links alone decide the rows, never the source's", async () => {
    const snapshotRows = await readLocalBranchLinkRows(
      makeSource({ links: branchLinks(["a", "b"]) }).prisma
    );

    const result = await getSharedBranchesServerPage(
      makeSource({ links: branchLinks(["a", "b", "stale-extra"]) }),
      SERVER_REQUEST,
      () => Promise.resolve(snapshot(snapshotRows))
    );

    assert.equal(result.total, 2);
    assert.deepEqual(
      result.items.map((item) => item.branchName),
      ["a", "b"]
    );
  });

  test("an analytics-only read failure does not reach the snapshot-backed list", async () => {
    const links = branchLinks(["a", "b"]);
    const snapshotRows = await readLocalBranchLinkRows(
      makeSource({ links }).prisma
    );
    const base = makeSource({ links });
    const baseClient = rawQueryClientOf(base);
    const baseQueryRaw = baseClient.$queryRawUnsafe.bind(baseClient);
    const source = {
      ...base,
      prisma: {
        client: new Proxy(baseClient, {
          get: (target, prop) => {
            if (prop !== "$queryRawUnsafe") {
              return Reflect.get(target, prop);
            }
            return (sql: string, ...args: unknown[]) =>
              sql.includes("FROM token_usage tu") &&
              !sql.includes("s.billing_mode")
                ? Promise.reject(new Error("analytics token read failed"))
                : baseQueryRaw(sql, ...args);
          },
        }),
      },
    } as unknown as BranchSyncSource;

    const result = await getSharedBranchesServerPage(
      source,
      SERVER_REQUEST,
      () => Promise.resolve(snapshot(snapshotRows))
    );

    assert.equal(result.total, 2);
  });
});

function linkReads(queries: string[]): number {
  return queries.filter((sql) => LINK_ROW_READ_RE.test(sql)).length;
}

function branchLinks(names: string[]) {
  return names.map((name, index) =>
    link({ branch_name: name, session_id: `session-${index}` })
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
