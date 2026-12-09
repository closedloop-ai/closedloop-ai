import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListSortDirection,
  type ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { describe, expect, it } from "vitest";
import {
  SESSION_STATUS_RAW_ORDERING,
  sessionListDefinition,
} from "@/app/agent-sessions/service/session-list-definition";
import {
  type CompiledListQuery,
  compileListQuery,
} from "@/lib/list-compiler/compile-list-query";
import { ListSqlType } from "@/lib/list-compiler/list-definition";
import { resolveListOrder } from "@/lib/list-compiler/list-order-sql";

const ORGANIZATION_ID = "0190a000-0000-7000-8000-0000000000aa";
const AFTER_ID = "0190a000-0000-7000-8000-000000000001";
const NOW = new Date("2026-11-16T12:00:00.000Z");
const COPIES_USAGE_SUBQUERY = /JOIN agent_session_token_events AS event/g;
const COST_SORT_VALUE = "session_cost_sort.extra_cost";
const ORDER_BY = /ORDER BY (.*) LIMIT/s;
const WHITESPACE_RUN = /\s+/g;
const COST_SORT_JOIN_FENCE = /OFFSET 0 \) AS session_cost_sort ON TRUE/;

const COST_DESC: ListSortRule[] = [
  { field: SessionListField.Cost, direction: ListSortDirection.Desc },
];

function definition() {
  return sessionListDefinition(
    {
      organizationId: ORGANIZATION_ID,
      statusOrdering: SESSION_STATUS_RAW_ORDERING,
    },
    NOW,
    { componentSessionIds: undefined }
  );
}

function compiledCostSort(): CompiledListQuery {
  const result = compileListQuery(definition(), {
    expression: { version: LIST_QUERY_EXPRESSION_VERSION, sorts: COST_DESC },
    limit: 25,
  });
  if (!result.ok) {
    throw new Error(`refused: ${result.refused.code}`);
  }
  return result.compiled;
}

function afterCursor(): (string | number)[] {
  const order = resolveListOrder(definition(), COST_DESC);
  if (!order.ok) {
    throw new Error(`refused: ${order.refused.code}`);
  }
  return order.keys.map((key) => {
    switch (key.type) {
      case ListSqlType.Float:
      case ListSqlType.Int:
        return 1.5;
      case ListSqlType.Uuid:
        return AFTER_ID;
      case ListSqlType.Text:
        return "a";
      default:
        return "2026-11-01T00:00:00.000Z";
    }
  });
}

function flat(text: string): string {
  return text.replaceAll(WHITESPACE_RUN, " ").trim();
}

describe("Sessions Cost sort statement (ISS-13467 DT-20, S2)", () => {
  it("computes the copies' usage once in a first window", () => {
    const text = flat(compiledCostSort().pageSql().text);

    expect(text.match(COPIES_USAGE_SUBQUERY)).toHaveLength(1);
    expect(text).toMatch(COST_SORT_JOIN_FENCE);
    expect(ORDER_BY.exec(text)?.[1]).toContain(COST_SORT_VALUE);
  });

  it("computes the copies' usage once in a next window and keys the predicate on the joined value", () => {
    const text = flat(compiledCostSort().pageSql(afterCursor()).text);

    expect(text.match(COPIES_USAGE_SUBQUERY)).toHaveLength(1);
    expect(text).toMatch(COST_SORT_JOIN_FENCE);
    const where = text.slice(text.indexOf(" WHERE "), text.indexOf("ORDER BY"));
    expect(where).toContain(COST_SORT_VALUE);
    expect(ORDER_BY.exec(text)?.[1]).toContain(COST_SORT_VALUE);
  });
});
