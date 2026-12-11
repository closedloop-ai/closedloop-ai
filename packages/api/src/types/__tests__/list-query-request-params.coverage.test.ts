import { describe, expect, it } from "vitest";
import { SESSION_SORT_RULES_QUERY_PARAM } from "../agent-session-sort.ts";
import {
  SESSION_SORT_BY_PARAM,
  SESSION_SORT_DIR_PARAM,
} from "../list-query-client-requests.ts";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  type ListQueryExpression,
  ListQueryRefusal,
  ListSortDirection,
  serializeListQueryExpression,
} from "../list-query-expression.ts";
import { SessionListField } from "../list-query-fields.ts";
import {
  branchListRequestParams,
  branchListRequestUrl,
  listRequestUrl,
  sessionListRequestParams,
  sessionListRequestUrl,
} from "../list-query-request-params.ts";
import { SESSION_STATUS } from "../session-status.ts";

const UNKNOWN_FIELD = "noSuchField";

function withQuery(
  expression: ListQueryExpression,
  extra: Record<string, string> = {}
): URLSearchParams {
  return new URLSearchParams({
    ...extra,
    [LIST_QUERY_EXPRESSION_PARAM]: serializeListQueryExpression(expression),
  });
}

const STATUS_FILTER: ListQueryExpression = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  filters: [
    {
      field: SessionListField.Status,
      operator: ListFilterOperator.IsAnyOf,
      values: [SESSION_STATUS.ACTIVE, SESSION_STATUS.ERROR],
    },
  ],
};

const COST_SORT: ListQueryExpression = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  sorts: [{ field: SessionListField.Cost, direction: ListSortDirection.Asc }],
};

const UNKNOWN_FILTER: ListQueryExpression = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  filters: [
    {
      field: UNKNOWN_FIELD,
      operator: ListFilterOperator.IsAnyOf,
      values: ["x"],
    },
  ],
};

describe("sessionListRequestParams", () => {
  it("returns the same params object when no listQuery travels", () => {
    const params = new URLSearchParams({ limit: "5" });
    expect(sessionListRequestParams(params)).toBe(params);
  });

  it("does not echo sortBy from a raw sorts param without listQuery", () => {
    const params = new URLSearchParams({
      [SESSION_SORT_RULES_QUERY_PARAM]: `${SessionListField.Cost}:asc`,
    });
    const result = sessionListRequestParams(params);
    expect(result.has(SESSION_SORT_BY_PARAM)).toBe(false);
  });

  it("drops listQuery, keeps companions, and appends each set value", () => {
    const result = sessionListRequestParams(
      withQuery(STATUS_FILTER, { limit: "5" })
    );
    expect(result.has(LIST_QUERY_EXPRESSION_PARAM)).toBe(false);
    expect(result.get("limit")).toBe("5");
    expect(result.getAll("statuses")).toEqual([
      SESSION_STATUS.ACTIVE,
      SESSION_STATUS.ERROR,
    ]);
    expect(result.has(SESSION_SORT_BY_PARAM)).toBe(false);
  });

  it("echoes the lead sort rule as sortBy/sortDir", () => {
    const result = sessionListRequestParams(withQuery(COST_SORT));
    expect(result.getAll(SESSION_SORT_RULES_QUERY_PARAM)).toEqual([
      `${SessionListField.Cost}:asc`,
    ]);
    expect(result.get(SESSION_SORT_BY_PARAM)).toBe(SessionListField.Cost);
    expect(result.get(SESSION_SORT_DIR_PARAM)).toBe(ListSortDirection.Asc);
  });

  it("keeps a sortBy that already travelled", () => {
    const result = sessionListRequestParams(
      withQuery(COST_SORT, {
        [SESSION_SORT_BY_PARAM]: SessionListField.Started,
      })
    );
    expect(result.getAll(SESSION_SORT_BY_PARAM)).toEqual([
      SessionListField.Started,
    ]);
    expect(result.has(SESSION_SORT_DIR_PARAM)).toBe(false);
  });

  it("throws on a listQuery that does not parse", () => {
    const params = new URLSearchParams({
      [LIST_QUERY_EXPRESSION_PARAM]: "{not json",
    });
    expect(() => sessionListRequestParams(params)).toThrow(
      `listQuery did not parse: ${ListQueryRefusal.Malformed}`
    );
  });

  it("throws on a listQuery the route refuses", () => {
    expect(() => sessionListRequestParams(withQuery(UNKNOWN_FILTER))).toThrow(
      `listQuery was refused: ${ListQueryRefusal.UnsupportedField}`
    );
  });
});

describe("branchListRequestParams", () => {
  it("returns the same params object when no listQuery travels", () => {
    const params = new URLSearchParams({ offset: "0" });
    expect(branchListRequestParams(params)).toBe(params);
  });

  it("throws on a listQuery the route refuses", () => {
    expect(() => branchListRequestParams(withQuery(UNKNOWN_FILTER))).toThrow(
      `listQuery was refused: ${ListQueryRefusal.UnsupportedField}`
    );
  });
});

describe("URL wrappers", () => {
  it("returns a new URL carrying the lowered params", () => {
    const url = new URL("https://api.test/agent-sessions");
    url.search = withQuery(STATUS_FILTER).toString();
    const next = sessionListRequestUrl(url);
    expect(next).not.toBe(url);
    expect(next.pathname).toBe("/agent-sessions");
    expect(next.searchParams.getAll("statuses")).toEqual([
      SESSION_STATUS.ACTIVE,
      SESSION_STATUS.ERROR,
    ]);
    expect(url.searchParams.has(LIST_QUERY_EXPRESSION_PARAM)).toBe(true);
  });

  it("returns an equal copy for a branch request without listQuery", () => {
    const url = new URL("https://api.test/branches?offset=0");
    const next = branchListRequestUrl(url);
    expect(next).not.toBe(url);
    expect(next.href).toBe(url.href);
  });

  it("listRequestUrl routes by path suffix", () => {
    const sessions = new URL("https://api.test/v1/agent-sessions");
    sessions.search = withQuery(STATUS_FILTER).toString();
    expect(listRequestUrl(sessions).searchParams.getAll("statuses")).toEqual([
      SESSION_STATUS.ACTIVE,
      SESSION_STATUS.ERROR,
    ]);

    const branches = new URL("https://api.test/v1/branches");
    branches.search = withQuery(UNKNOWN_FILTER).toString();
    expect(() => listRequestUrl(branches)).toThrow(
      ListQueryRefusal.UnsupportedField
    );

    const other = new URL("https://api.test/v1/agent-sessions/abc");
    other.search = withQuery(UNKNOWN_FILTER).toString();
    expect(listRequestUrl(other)).toBe(other);
  });
});
