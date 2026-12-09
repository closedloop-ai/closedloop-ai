import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  type BranchMetricEventEvidenceRequest,
  branchMetricEvidenceStatement,
} from "../src/main/database/branch-metric-event-provenance.js";
import { evidenceColumns } from "../src/main/database/branch-metric-event-sql.js";

describe("Branch metric evidence statement shape", () => {
  for (const withWindow of [false, true]) {
    test(`every arm selects the statement's columns in order (window: ${withWindow})`, () => {
      const { sql } = branchMetricEvidenceStatement(request(withWindow));
      const arms = [...sql.matchAll(ARM_SELECT_LIST_RE)].map((match) =>
        selectListAliases(match[1] ?? "")
      );

      assert.equal(arms.length, withWindow ? 4 : 2);
      for (const aliases of arms) {
        assert.deepEqual(aliases, [...evidenceColumns(withWindow)]);
      }
    });
  }

  test("binds each fragment's values to its own placeholders", () => {
    const statement = branchMetricEvidenceStatement(request(true));
    const placeholderCount = statement.sql.split("?").length - 1;
    assert.equal(placeholderCount, statement.parameters.length);

    const windowCteAt = statement.sql.indexOf(WINDOW_BOUNDS_VALUES);
    assert.ok(windowCteAt >= 0);
    const windowValuesAt = placeholderOrdinal(statement.sql, windowCteAt);
    assert.deepEqual(statement.parameters.slice(windowValuesAt), [
      WINDOW_START,
      WINDOW_END,
      JSON.stringify([BUCKET_EDGE]),
    ]);
    assert.deepEqual(statement.parameters.slice(0, windowValuesAt), [
      "acme/app",
      "feat/a",
      "acme/app",
      "feat/b",
      METRIC_START,
      METRIC_END,
    ]);
  });
});

function request(withWindow: boolean): BranchMetricEventEvidenceRequest {
  return {
    bounds: { startIso: METRIC_START, endIso: METRIC_END },
    branchKeys: [
      { repoFullName: "acme/app", branchName: "feat/a" },
      { repoFullName: "acme/app", branchName: "feat/b" },
    ],
    ...(withWindow
      ? {
          window: {
            startIso: WINDOW_START,
            endIso: WINDOW_END,
            bucketBoundaries: [BUCKET_EDGE],
          },
        }
      : {}),
  };
}

function selectListAliases(selectList: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = "";
  for (const char of selectList) {
    if (char === "'") {
      quoted = !quoted;
    } else if (!quoted && char === "(") {
      depth += 1;
    } else if (!quoted && char === ")") {
      depth -= 1;
    } else if (!(quoted || depth > 0) && char === ",") {
      items.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  items.push(current);
  return items.map((item) => item.trim().match(ALIAS_RE)?.[1] ?? item.trim());
}

function placeholderOrdinal(sql: string, position: number): number {
  return sql.slice(0, position).split("?").length - 1;
}

const ARM_SELECT_LIST_RE =
  /SELECT\s+('[a-z_]+' AS row_kind,[\s\S]*?)\n\s*FROM /g;
const ALIAS_RE = /\bAS\s+(\w+)$/i;
const WINDOW_BOUNDS_VALUES = "window_bounds(start_iso, end_iso, bounds_json)";
const METRIC_START = "2026-06-01T00:00:00.000Z";
const METRIC_END = "2026-06-30T23:59:59.999Z";
const WINDOW_START = "2026-06-02T00:00:00.000Z";
const WINDOW_END = "2026-06-29T00:00:00.000Z";
const BUCKET_EDGE = "2026-06-15T00:00:00.000Z";
