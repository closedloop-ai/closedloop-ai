import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, test } from "vitest";
import { SessionListCursorSortKey } from "../src/main/agent-sync/agent-session-read-model.js";
import { BRANCH_WRITE_METHOD_VALUES } from "../src/main/database/db-constants.js";
import {
  buildListCursorFilterClause,
  buildUsageFilterClause,
  listCursorPageSortExpression,
} from "../src/main/database/session-aggregate-filters.js";

const PLACEHOLDER_RE = /\$(\d+)/g;

const LIKE_PLACEHOLDER_RE = /LIKE (\$\d+)/g;

const LEADING_WHERE_RE = /^WHERE /;

const CANONICAL_STATUS_EXPR = "lower(s.status)";

const WINDOW_START = new Date("2026-08-01T00:00:00.000Z");
const WINDOW_END = new Date("2026-08-31T23:59:59.000Z");

const LIST_WINDOW_TS = "s.last_activity_at";

describe("buildListCursorFilterClause placeholder numbering", () => {
  test("an empty request renders no clause and no params, not a bare WHERE", () => {
    const { clause, params } = buildListCursorFilterClause({});

    assert.equal(clause, "");
    assert.deepEqual(params, []);
  });

  test("startDate alone binds $1 to the ISO lower bound", () => {
    const { clause, params } = buildListCursorFilterClause({
      startDate: WINDOW_START,
    });

    assert.equal(clause, `WHERE ${LIST_WINDOW_TS} >= $1`);
    assert.deepEqual(params, [WINDOW_START.toISOString()]);
  });

  test("endDate alone binds $1 to the ISO upper bound", () => {
    const { clause, params } = buildListCursorFilterClause({
      endDate: WINDOW_END,
    });

    assert.equal(clause, `WHERE ${LIST_WINDOW_TS} <= $1`);
    assert.deepEqual(params, [WINDOW_END.toISOString()]);
  });

  test("both bounds number in request order, lower bound first", () => {
    const { clause, params } = buildListCursorFilterClause({
      startDate: WINDOW_START,
      endDate: WINDOW_END,
    });

    assert.equal(
      clause,
      `WHERE ${LIST_WINDOW_TS} >= $1 AND ${LIST_WINDOW_TS} <= $2`
    );
    assert.deepEqual(params, [
      WINDOW_START.toISOString(),
      WINDOW_END.toISOString(),
    ]);
  });

  test("a statuses-only request reaches the clause with no window", () => {
    const { clause, params } = buildListCursorFilterClause({
      statuses: [SESSION_STATUS.INACTIVE],
    });

    assert.match(clause, LEADING_WHERE_RE);
    assert.ok(clause.includes(`= '${SESSION_STATUS.INACTIVE}'`));
    assert.deepEqual(params, []);
    assert.deepEqual(placeholderViolations(clause, params), []);
  });

  test("an active-only request renders a clause that binds nothing", () => {
    const { clause, params } = buildListCursorFilterClause({
      statuses: [SESSION_STATUS.ACTIVE],
    });

    assert.match(clause, LEADING_WHERE_RE);
    assert.ok(
      clause.includes(`(${CANONICAL_STATUS_EXPR} = '${SESSION_STATUS.ACTIVE}')`)
    );
    assert.ok(!clause.includes("ended_at"));
    assert.deepEqual(params, []);
    assert.deepEqual(placeholderViolations(clause, params), []);
  });

  test("an unrecognized status falls through to a parameterized equality", () => {
    const { clause, params } = buildListCursorFilterClause({
      statuses: ["NotAStatus"],
    });

    assert.deepEqual(params, ["notastatus"]);
    assert.deepEqual(placeholderViolations(clause, params), []);
  });

  test("multiple statuses OR together and number across the group boundary", () => {
    const { clause, params } = buildListCursorFilterClause({
      statuses: ["NotAStatus", "AlsoNotAStatus"],
    });

    assert.deepEqual(params, ["notastatus", "alsonotastatus"]);
    assert.ok(clause.includes(" OR "));
    assert.deepEqual(placeholderViolations(clause, params), []);
  });

  test("search binds one pattern, resolved identities, then displayed branch methods", () => {
    const { clause, params } = buildListCursorFilterClause({
      search: "Alpha_Run",
    });

    assert.deepEqual(params, [
      String.raw`%alpha\_run%`,
      "[]",
      "[]",
      ...BRANCH_WRITE_METHOD_VALUES,
    ]);
    assert.deepEqual(placeholderViolations(clause, params), []);

    const likePlaceholders = [...clause.matchAll(LIKE_PLACEHOLDER_RE)].map(
      (match) => match[1]
    );
    assert.ok(likePlaceholders.length > 0);
    assert.deepEqual(new Set(likePlaceholders), new Set(["$1"]));
  });

  test("all four groups together number contiguously in emission order", () => {
    const { clause, params } = buildListCursorFilterClause({
      startDate: WINDOW_START,
      endDate: WINDOW_END,
      search: "alpha",
      statuses: ["NotAStatus"],
    });

    assert.deepEqual(params, [
      WINDOW_START.toISOString(),
      WINDOW_END.toISOString(),
      "notastatus",
      "%alpha%",
      "[]",
      "[]",
      ...BRANCH_WRITE_METHOD_VALUES,
    ]);
    assert.deepEqual(placeholderViolations(clause, params), []);

    assert.ok(clause.includes(`${LIST_WINDOW_TS} >= $1`));
    assert.ok(clause.includes(`${LIST_WINDOW_TS} <= $2`));
    assert.ok(clause.includes("= $3"));
    assert.ok(clause.includes("LIKE $4"));
  });

  test("every subset keeps placeholders and params consistent", () => {
    const requests = filterGroupSubsets([
      { startDate: WINDOW_START },
      { endDate: WINDOW_END },
      { statuses: ["NotAStatus"] },
      { search: "needle" },
    ]);

    assert.equal(requests.length, 16);
    for (const request of requests) {
      const { clause, params } = buildListCursorFilterClause(request);

      assert.equal(clause === "", params.length === 0);
      assert.deepEqual(placeholderViolations(clause, params), []);
    }
  });
});

describe("listCursorPageSortExpression", () => {
  test("LastActivity orders by the denormalized activity column", () => {
    assert.equal(
      listCursorPageSortExpression(SessionListCursorSortKey.LastActivity),
      "sort_last_activity_at"
    );
  });

  test("Started orders by the started-at floor column", () => {
    assert.equal(
      listCursorPageSortExpression(SessionListCursorSortKey.Started),
      "sort_started_at"
    );
  });

  test("Updated orders by the natural cursor column", () => {
    assert.equal(
      listCursorPageSortExpression(SessionListCursorSortKey.Updated),
      "updated_at"
    );
  });

  test("every sort key resolves to a distinct column", () => {
    const keys = Object.values(SessionListCursorSortKey);
    const columns = keys.map((key) => listCursorPageSortExpression(key));

    for (const column of columns) {
      assert.equal(typeof column, "string");
      assert.ok(column.length > 0);
    }
    assert.equal(new Set(columns).size, keys.length);
  });
});

describe("buildUsageFilterClause", () => {
  test("an empty filter set renders no clause, not a bare WHERE", () => {
    const { clause, params } = buildUsageFilterClause({});

    assert.equal(clause, "");
    assert.deepEqual(params, []);
  });

  test("a harness filter renders a parameterized condition", () => {
    const { clause, params } = buildUsageFilterClause({ harness: "claude" });

    assert.equal(clause, "WHERE s.harness = $1");
    assert.deepEqual(params, ["claude"]);
  });
});

function placeholderViolations(
  clause: string,
  params: readonly unknown[]
): string[] {
  const indexes = [...clause.matchAll(PLACEHOLDER_RE)].map((match) =>
    Number(match[1])
  );
  const violations: string[] = [];

  for (const index of indexes) {
    if (index < 1 || index > params.length) {
      violations.push(
        `placeholder $${index} has no param (${params.length} bound)`
      );
    }
  }

  const referenced = new Set(indexes);
  for (let index = 1; index <= params.length; index++) {
    if (!referenced.has(index)) {
      violations.push(`param $${index} is never referenced`);
    }
  }

  const firstAppearance = [...referenced];
  const ascending = firstAppearance.toSorted((left, right) => left - right);
  if (firstAppearance.join(",") !== ascending.join(",")) {
    violations.push(
      `placeholders first appear as ${firstAppearance.join(",")}, not in push order ${ascending.join(",")}`
    );
  }

  return violations;
}

function filterGroupSubsets<T extends object>(groups: readonly T[]): T[] {
  let subsets: T[][] = [[]];
  for (const group of groups) {
    const extended: T[][] = [];
    for (const subset of subsets) {
      extended.push(subset, [...subset, group]);
    }
    subsets = extended;
  }
  return subsets.map((subset) => Object.assign({}, ...subset) as T);
}
