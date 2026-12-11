import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { describe, expect, it } from "vitest";
import {
  issuesListFixture,
  issuesPagedListRoutes,
} from "../stories/surfaces-v2/fixtures/issues-list-fixtures";

const [first, second, third] = issuesListFixture;
if (!(first && second && third)) {
  throw new Error("Expected three issue fixtures");
}
const ISSUES = [
  { ...first, id: "b", title: "Bravo" },
  { ...second, id: "c", title: "Charlie" },
  { ...third, id: "a", title: "Alpha" },
];

type Page = { items: { id: string }[] };

function read(query: URLSearchParams): unknown {
  const routes: FixtureRoute[] = issuesPagedListRoutes(ISSUES);
  const [route] = routes;
  if (route?.path !== "/documents") {
    throw new Error("Expected the paged /documents read first");
  }
  return route.respond({
    body: undefined,
    method: "GET",
    pathname: route.path,
    search: `?${query.toString()}`,
    searchParams: query,
  });
}

function ids(value: unknown): string[] {
  return (value as Page).items.map((item) => item.id);
}

function keyset(extra: Record<string, string> = {}) {
  return new URLSearchParams({
    pageMode: ListPageMode.Keyset,
    limit: "10",
    ...extra,
  });
}

function titleSort(direction: string) {
  return JSON.stringify({
    version: LIST_QUERY_EXPRESSION_VERSION,
    sorts: [{ field: DocumentListField.Title, direction }],
  });
}

describe("issuesPagedListRoutes offset read", () => {
  it("starts at offset 0 when the read names none", () => {
    const page = read(new URLSearchParams({ limit: "2" }));
    expect(page).toMatchObject({ offset: 0, limit: 2, hasMore: true });
    expect(ids(page)).toEqual(["b", "c"]);
  });
});

describe("issuesPagedListRoutes unpaged read", () => {
  it("answers a read with no limit with the whole issue list, not an offset page", () => {
    expect(read(new URLSearchParams())).toEqual(ISSUES);
  });

  it("answers a keyset read with no limit through the fixture read instead of refusing it", () => {
    const query = new URLSearchParams({ pageMode: ListPageMode.Keyset });
    expect(ids(read(query))).toEqual(["b", "c", "a"]);
  });
});

describe("issuesPagedListRoutes keyset read", () => {
  it("keeps the fixture order when the read carries no list query", () => {
    expect(ids(read(keyset()))).toEqual(["b", "c", "a"]);
  });

  it("orders by title ascending for a Name sort", () => {
    const query = keyset({
      [LIST_QUERY_EXPRESSION_PARAM]: titleSort(ListSortDirection.Asc),
    });
    expect(ids(read(query))).toEqual(["a", "b", "c"]);
  });

  it("orders by title descending for a descending Name sort", () => {
    const query = keyset({
      [LIST_QUERY_EXPRESSION_PARAM]: titleSort(ListSortDirection.Desc),
    });
    expect(ids(read(query))).toEqual(["c", "b", "a"]);
  });

  it("keeps the fixture order when the list query fails the schema", () => {
    const query = keyset({
      [LIST_QUERY_EXPRESSION_PARAM]: JSON.stringify({ version: 999 }),
    });
    expect(ids(read(query))).toEqual(["b", "c", "a"]);
  });

  it("keeps the fixture order for a sort on another field", () => {
    const query = keyset({
      [LIST_QUERY_EXPRESSION_PARAM]: JSON.stringify({
        version: LIST_QUERY_EXPRESSION_VERSION,
        sorts: [],
      }),
    });
    expect(ids(read(query))).toEqual(["b", "c", "a"]);
  });
});
