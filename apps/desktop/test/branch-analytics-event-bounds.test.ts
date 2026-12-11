import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { getSharedBranchAnalytics } from "../src/main/branch/branch-analytics-read.js";
import { BRANCH_COST_SLICES_SQL_TAG } from "../src/main/database/branch-cost-window-reads.js";
import { link, makeSource } from "./shared-branches-test-helpers.js";

const finiteRequest = {
  startDate: "2026-06-24T00:00:00.000Z",
  endDate: "2026-07-01T00:00:00.000Z",
};
const expectedPriorStart = "2026-06-17T00:00:00.000Z";

describe("Desktop Branch analytics canonical event bounds", () => {
  test("the analytics read reads the prior/current span, never only the request span", async () => {
    const { source, queries } = captureMetricEventQueries();
    await getSharedBranchAnalytics(source, finiteRequest);

    const provenance = onlyEvidenceQuery(queries);
    assert.deepEqual(outsideBounds(provenance), [
      expectedPriorStart,
      finiteRequest.endDate,
    ]);
    assert.deepEqual(inWindowBounds(provenance), [
      expectedPriorStart,
      finiteRequest.endDate,
    ]);
    assert.equal(
      provenance.parameters.includes(finiteRequest.startDate),
      false
    );
  });

  test("the analytics read retains end-only All behavior", async () => {
    const capture = captureMetricEventQueries();
    await getSharedBranchAnalytics(capture.source);
    const provenance = onlyEvidenceQuery(capture.queries);
    const [outsideStart, outsideEnd] = outsideBounds(provenance);
    assert.equal(outsideStart, null);
    assert.equal(typeof outsideEnd, "string");
    assert.deepEqual(inWindowBounds(provenance), [null, outsideEnd]);
  });
});

function captureMetricEventQueries(): {
  source: ReturnType<typeof makeSource>;
  queries: CapturedQuery[];
} {
  const queries: CapturedQuery[] = [];
  const source = makeSource({ links: [link({})] }, (sql, parameters = []) => {
    if (
      sql.includes("FROM token_events") &&
      !sql.includes(BRANCH_COST_SLICES_SQL_TAG)
    ) {
      queries.push({
        provenance: sql.includes("canonical_outside_events AS"),
        sql,
        parameters,
      });
    }
  });
  return { source, queries };
}

function onlyEvidenceQuery(queries: readonly CapturedQuery[]): CapturedQuery {
  const [query, ...rest] = queries;
  if (
    !query?.provenance ||
    rest.length > 0 ||
    !query.sql.includes(WINDOW_SUMS_CTE)
  ) {
    throw new Error(
      "Expected exactly one evidence statement carrying the in-window sums"
    );
  }
  return query;
}

function outsideBounds(query: CapturedQuery): readonly unknown[] {
  return query.parameters.slice(-5, -3);
}

function inWindowBounds(query: CapturedQuery): readonly unknown[] {
  return query.parameters.slice(-3, -1);
}

type CapturedQuery = {
  provenance: boolean;
  sql: string;
  parameters: readonly unknown[];
};

const WINDOW_SUMS_CTE = "window_sums AS";
