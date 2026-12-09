import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";
import { getSharedBranchUsage } from "../src/main/branch/shared-branches-api.js";
import {
  EVENT_WINDOW_START_RE,
  link,
  makeSource,
} from "./shared-branches-test-helpers.js";

vi.mock(
  "../src/main/branch/shared-branches-default-eligibility.js",
  async (importOriginal) =>
    (
      await import("./helpers/complete-eligibility-snapshot.js")
    ).withCompleteEligibility(await importOriginal())
);

const eventScans = (sqls: string[]) =>
  sqls.filter(
    (sql) =>
      sql.includes("FROM token_events") &&
      !sql.includes("WITH evidence_size AS MATERIALIZED")
  );

describe("ISS-4941: getSharedBranchUsage token_events window pushdown", () => {
  test("carries the window into its token_events scan", async () => {
    const windowedSqls: string[] = [];
    await getSharedBranchUsage(
      makeSource({ links: [link({})] }, (sql) => windowedSqls.push(sql)),
      { startDate: "2026-06-01T00:00:00.000Z" }
    );
    const scans = eventScans(windowedSqls);
    assert.equal(scans.length, 1);
    assert.match(scans[0] ?? "", EVENT_WINDOW_START_RE);
  });

  test("all-time still reads the corpus unbounded — there is no window to push", async () => {
    const allTimeSqls: string[] = [];
    await getSharedBranchUsage(
      makeSource({ links: [link({})] }, (sql) => allTimeSqls.push(sql))
    );
    const allTimeScans = eventScans(allTimeSqls);
    assert.equal(allTimeScans.length, 1);
    assert.doesNotMatch(allTimeScans[0] ?? "", EVENT_WINDOW_START_RE);
  });
});
