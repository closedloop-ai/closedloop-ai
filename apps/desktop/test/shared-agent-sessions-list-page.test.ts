import {
  type AgentSessionListResponse,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session";
import {
  LIST_PAGE_CAPABILITY,
  ListPageRefusal,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  ListQueryRefusal,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { ListQueryExecution } from "@repo/api/src/types/list-query-observability";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it, vi } from "vitest";
import { readSharedAgentSessionsListPage } from "../src/main/dashboard/agent-dashboard-session-list-page.js";
import {
  currentSessionListQueryObservation,
  runWithSessionListQueryObservation,
} from "../src/main/session/session-list-query-observability.js";
import {
  decodeLocalSessionsCursor,
  encodeLocalSessionsCursor,
} from "../src/shared/local-sessions-list-page.js";
import type {
  SharedAgentSessionsListPageResult,
  SharedAgentSessionsListRequest,
} from "../src/shared/shared-agent-sessions-contract.js";

const LIMIT = 2;
const STATUSES = ["active"];

function listOver(count: number) {
  const population = Array.from({ length: count }, (_, index) => ({
    id: `session-${index}`,
  }));
  return vi.fn(
    (
      request: SharedAgentSessionsListRequest
    ): Promise<AgentSessionListResponse> => {
      const offset = request.offset ?? 0;
      const limit = request.limit ?? population.length;
      return Promise.resolve({
        items: population.slice(
          offset,
          offset + limit
        ) as AgentSessionListResponse["items"],
        total: population.length,
        viewerScope: AgentSessionViewerScope.Self,
      });
    }
  );
}

function pageOf(result: SharedAgentSessionsListPageResult) {
  if ("refused" in result) {
    throw new Error(`refused: ${result.refused}`);
  }
  return result.page;
}

describe("local Sessions listPage envelope", () => {
  it("serves the first page with its total and a local cursor to the next", async () => {
    const list = listOver(5);

    const page = pageOf(
      await readSharedAgentSessionsListPage(
        { statuses: STATUSES, limit: LIMIT },
        list
      )
    );

    expect(page.items.map((item) => item.id)).toEqual([
      "session-0",
      "session-1",
    ]);
    expect(page.total).toBe(5);
    expect(page.hasMore).toBe(true);
    expect(page.facets).toBeUndefined();
    expect(page.pageInfo).toMatchObject({
      capability: LIST_PAGE_CAPABILITY,
      limit: LIMIT,
    });
    expect(decodeLocalSessionsCursor(page.nextCursor ?? "")).toMatchObject({
      v: 1,
      local: true,
      offset: 2,
    });
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({ statuses: STATUSES, limit: LIMIT, offset: 0 })
    );
  });

  it("walks every row once, carries the total on the first page only, and ends", async () => {
    const list = listOver(5);
    const seen: string[] = [];
    const totals: (number | undefined)[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = pageOf(
        await readSharedAgentSessionsListPage(
          { statuses: STATUSES, limit: LIMIT, cursor },
          list
        )
      );
      seen.push(...page.items.map((item) => item.id));
      totals.push(page.total);
      cursor = page.hasMore ? page.nextCursor : undefined;
      pages += 1;
    } while (cursor !== undefined && pages < 10);

    expect(seen).toEqual([
      "session-0",
      "session-1",
      "session-2",
      "session-3",
      "session-4",
    ]);
    expect(totals).toEqual([5, undefined, undefined]);
  });

  it("ends the walk on an empty page rather than looping on a shrunk population", async () => {
    const first = pageOf(
      await readSharedAgentSessionsListPage(
        { statuses: STATUSES, limit: LIMIT },
        listOver(9)
      )
    );
    const shrunk = vi.fn(() =>
      Promise.resolve({
        items: [],
        total: 9,
        viewerScope: AgentSessionViewerScope.Self,
      })
    );

    const page = pageOf(
      await readSharedAgentSessionsListPage(
        { statuses: STATUSES, limit: LIMIT, cursor: first.nextCursor },
        shrunk
      )
    );

    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeUndefined();
  });
});

describe("local Sessions listPage continuation size (ISS-14526)", () => {
  it("continues the same walk when a continuation reads a larger batch", async () => {
    const list = listOver(9);
    const first = pageOf(
      await readSharedAgentSessionsListPage(
        { statuses: STATUSES, limit: LIMIT },
        list
      )
    );

    const next = pageOf(
      await readSharedAgentSessionsListPage(
        { statuses: STATUSES, limit: LIMIT * 3, cursor: first.nextCursor },
        list
      )
    );

    expect(next.items.map((item) => item.id)).toEqual([
      "session-2",
      "session-3",
      "session-4",
      "session-5",
      "session-6",
      "session-7",
    ]);
    expect(next.pageInfo.limit).toBe(LIMIT * 3);
  });

  it("still refuses a cursor issued under other filters at any size", async () => {
    const list = listOver(9);
    const first = pageOf(
      await readSharedAgentSessionsListPage(
        { statuses: STATUSES, limit: LIMIT },
        list
      )
    );

    const result = await readSharedAgentSessionsListPage(
      {
        statuses: [SESSION_STATUS.INACTIVE],
        limit: LIMIT * 3,
        cursor: first.nextCursor,
      },
      list
    );

    expect(result).toEqual({ refused: ListPageRefusal.CursorQueryMismatch });
  });
});

describe("local Sessions listPage refusals", () => {
  it("refuses a third legacy sort rule as TooManySortRules before reading", async () => {
    const list = listOver(3);

    const result = await readSharedAgentSessionsListPage(
      { limit: LIMIT, sorts: ["repo:asc", "cost:desc", "started:asc"] },
      list
    );

    expect(result).toEqual({ refused: ListQueryRefusal.TooManySortRules });
    expect(list).not.toHaveBeenCalled();
  });

  it("refuses a three-rule list query expression as TooManySortRules", async () => {
    const list = listOver(3);

    const result = await readSharedAgentSessionsListPage(
      {
        limit: LIMIT,
        [LIST_QUERY_EXPRESSION_PARAM]: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          sorts: [
            {
              field: SessionListField.Repo,
              direction: ListSortDirection.Asc,
            },
            { field: SessionListField.Cost, direction: ListSortDirection.Desc },
            {
              field: SessionListField.Started,
              direction: ListSortDirection.Asc,
            },
          ],
        },
      },
      list
    );

    expect(result).toEqual({ refused: ListQueryRefusal.TooManySortRules });
    expect(list).not.toHaveBeenCalled();
  });

  it("serves one or two rules, and a repeated column as one rule", async () => {
    for (const sorts of [
      ["repo:asc"],
      ["repo:asc", "cost:desc"],
      ["repo:asc", "repo:desc"],
      ["repo:asc", " repo:desc"],
    ]) {
      const page = pageOf(
        await readSharedAgentSessionsListPage(
          { limit: LIMIT, sorts },
          listOver(3)
        )
      );
      expect(page.items).toHaveLength(LIMIT);
    }
  });

  it("refuses a cursor it did not issue as CursorMalformed", async () => {
    const list = listOver(3);

    for (const cursor of ["not-a-cursor", btoa(JSON.stringify({ v: 2 })), 42]) {
      const result = await readSharedAgentSessionsListPage(
        { limit: LIMIT, cursor },
        list
      );
      expect(result).toEqual({ refused: ListPageRefusal.CursorMalformed });
    }
    expect(list).not.toHaveBeenCalled();
  });

  it("records a refused execution for a refusal value, and none for a served page", async () => {
    const executionOf = (request: unknown) =>
      runWithSessionListQueryObservation(request, async () => {
        await readSharedAgentSessionsListPage(request, listOver(3));
        return currentSessionListQueryObservation().execution;
      });

    expect(
      await executionOf({
        limit: LIMIT,
        sorts: ["repo:asc", "cost:desc", "started:asc"],
      })
    ).toBe(ListQueryExecution.Refused);
    expect(await executionOf({ limit: LIMIT, cursor: "not-a-cursor" })).toBe(
      ListQueryExecution.Refused
    );
    expect(await executionOf({ limit: LIMIT })).toBeUndefined();
  });

  it("refuses a cursor issued under other filters as CursorQueryMismatch", async () => {
    const list = listOver(5);
    const cursor = encodeLocalSessionsCursor({ offset: 2, q: "other" });

    const result = await readSharedAgentSessionsListPage(
      { statuses: STATUSES, limit: LIMIT, cursor },
      list
    );

    expect(result).toEqual({ refused: ListPageRefusal.CursorQueryMismatch });
    expect(list).not.toHaveBeenCalled();
  });
});
