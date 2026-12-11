import {
  LIST_PAGE_CAPABILITY,
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  ListFilterOperator,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { parseListQueryExpression } from "@repo/api/src/types/list-query-expression-schema";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it, vi } from "vitest";
import {
  agentSessionsKeysetSearchParams,
  readAgentSessionsKeysetGroups,
  readAgentSessionsKeysetPage,
} from "../agent-sessions-keyset";

const CURSOR = "eyJ2IjoxfQ";
const UNREADABLE_SORT = /cannot state sorts/;
const MORE_WITHOUT_CURSOR = /no cursor/;

describe("agentSessionsKeysetSearchParams (ISS-13034 T-6.6)", () => {
  it("sends filters and sorts as listQuery beside the scope, the page size and the cursor", () => {
    const params = agentSessionsKeysetSearchParams({
      filters: {
        statuses: [SESSION_STATUS.ACTIVE],
        sortBy: SessionListField.Cost,
        sortDir: "desc",
        viewerScope: "organization",
        listSearch: "auth",
        search: "desktop-only hint",
        countOnly: true,
        limit: 25,
        offset: 75,
      },
      limit: 50,
      cursor: CURSOR,
    });

    expect(params.get("pageMode")).toBe(ListPageMode.Keyset);
    expect(params.get("limit")).toBe("50");
    expect(params.get("cursor")).toBe(CURSOR);
    expect(params.get("viewerScope")).toBe("organization");
    expect(params.get("search")).toBe("auth");
    for (const legacy of ["offset", "countOnly", "statuses", "sortBy"]) {
      expect(params.has(legacy)).toBe(false);
    }
    const expression = parseListQueryExpression(
      params.get(LIST_QUERY_EXPRESSION_PARAM) ?? ""
    );
    expect(expression).toMatchObject({
      ok: true,
      expression: {
        filters: [
          {
            field: SessionListField.Status,
            operator: ListFilterOperator.IsAnyOf,
            values: [SESSION_STATUS.ACTIVE],
          },
        ],
        sorts: [
          { field: SessionListField.Cost, direction: ListSortDirection.Desc },
        ],
      },
    });
  });

  it("sends no listQuery when nothing filters or sorts", () => {
    const params = agentSessionsKeysetSearchParams({
      filters: { userId: "user-1" },
      limit: 25,
    });

    expect(params.has(LIST_QUERY_EXPRESSION_PARAM)).toBe(false);
    expect(params.get("userId")).toBe("user-1");
    expect(params.has("cursor")).toBe(false);
  });

  it("refuses a sort the expression cannot state rather than sending it as a legacy param", () => {
    expect(() =>
      agentSessionsKeysetSearchParams({
        filters: { sorts: ["not-a-rule"] },
        limit: 25,
      })
    ).toThrow(UNREADABLE_SORT);
  });
});

describe("readAgentSessionsKeysetPage (ISS-13034 T-6.6)", () => {
  it("refuses a page that says more rows follow but carries no cursor", async () => {
    const get = vi.fn().mockResolvedValue({
      items: [],
      hasMore: true,
      pageInfo: {
        capability: LIST_PAGE_CAPABILITY,
        limit: 25,
        now: "2026-11-05T00:00:00.000Z",
      },
    });

    await expect(
      readAgentSessionsKeysetPage({ get }, { filters: {}, limit: 25 })
    ).rejects.toThrow(MORE_WITHOUT_CURSOR);
    expect(get).toHaveBeenCalledWith(
      `/agent-sessions?pageMode=${ListPageMode.Keyset}&limit=25`
    );
  });
});

describe("grouped Sessions reads (PLN-2230 D11)", () => {
  it("pages one nested cell by its keys, without the aggregates its headers carry", () => {
    const params = agentSessionsKeysetSearchParams({
      filters: { statuses: [SESSION_STATUS.ACTIVE] },
      limit: 25,
      cursor: CURSOR,
      group: {
        groupBy: SessionListField.Harness,
        groupKey: "claude",
        secondaryGroupBy: SessionListField.Model,
        secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
      },
    });

    expect({
      groupBy: params.get("groupBy"),
      groupKey: params.get("groupKey"),
      secondaryGroupBy: params.get("secondaryGroupBy"),
      secondaryGroupKey: params.get("secondaryGroupKey"),
      includeAggregates: params.get("includeAggregates"),
      cursor: params.get("cursor"),
      view: params.get("view"),
    }).toEqual({
      groupBy: SessionListField.Harness,
      groupKey: "claude",
      secondaryGroupBy: SessionListField.Model,
      secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
      includeAggregates: "false",
      cursor: CURSOR,
      view: null,
    });
  });

  it("reads the headers of the filtered set as view=groups", async () => {
    const groups = {
      groups: [{ key: "claude", count: 3 }],
      total: 3,
      pageInfo: {
        capability: LIST_PAGE_CAPABILITY,
        limit: 25,
        now: "2026-11-06T00:00:00.000Z",
      },
    };
    const get = vi.fn().mockResolvedValue(groups);

    const read = await readAgentSessionsKeysetGroups(
      { get },
      { filters: {}, limit: 25, groupBy: SessionListField.Harness }
    );

    expect(read).toEqual(groups);
    expect(get).toHaveBeenCalledWith(
      `/agent-sessions?pageMode=${ListPageMode.Keyset}&limit=25&view=${ListPageView.Groups}&groupBy=${SessionListField.Harness}`
    );
  });
});
