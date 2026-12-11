import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  LIST_PAGE_CURSOR_MAX_LENGTH,
  LIST_PAGE_GROUP_KEY_MAX_LENGTH,
  LIST_PAGE_GROUP_PARAM_MAX_LENGTH,
  ListPageMode,
  ListPageView,
} from "../list-page-contract.ts";
import {
  addListPageIncludeAggregatesIssues,
  addListPageRequestIssues,
  addListPageSecondaryGroupIssues,
  listPageIncludeAggregatesShape,
  listPageRequestShape,
  listPageSecondaryGroupShape,
} from "../list-page-contract-schema.ts";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
} from "../list-query-expression.ts";
import { TABLE_PAGE_SIZE_MAX } from "../table-page-size-limits.ts";

const MAX_SEARCH = 10;

const requestSchema = z
  .object(listPageRequestShape(MAX_SEARCH))
  .strict()
  .superRefine(addListPageRequestIssues);

const secondarySchema = z
  .object({
    view: z.enum(ListPageView).optional(),
    groupBy: z.string().optional(),
    ...listPageSecondaryGroupShape,
  })
  .superRefine(addListPageSecondaryGroupIssues);

const aggregatesSchema = z
  .object({
    groupKey: z.string().optional(),
    ...listPageIncludeAggregatesShape,
  })
  .superRefine(addListPageIncludeAggregatesIssues);

const BASE = { pageMode: ListPageMode.Keyset, limit: "25" };

function issuePaths(result: {
  success: boolean;
  error?: z.ZodError;
}): string[] {
  return (result.error?.issues ?? []).map((issue) => issue.path.join("."));
}

describe("listPageRequestShape", () => {
  it("accepts the minimal keyset request and coerces limit", () => {
    const parsed = requestSchema.safeParse(BASE);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ pageMode: ListPageMode.Keyset, limit: 25 });
  });

  it("refuses any pageMode but keyset", () => {
    expect(
      issuePaths(requestSchema.safeParse({ ...BASE, pageMode: "offset" }))
    ).toEqual(["pageMode"]);
  });

  it("bounds limit to 1..TABLE_PAGE_SIZE_MAX integers", () => {
    expect(requestSchema.safeParse({ ...BASE, limit: "1" }).success).toBe(true);
    expect(
      requestSchema.safeParse({ ...BASE, limit: String(TABLE_PAGE_SIZE_MAX) })
        .success
    ).toBe(true);
    for (const limit of ["0", String(TABLE_PAGE_SIZE_MAX + 1), "1.5"]) {
      expect(issuePaths(requestSchema.safeParse({ ...BASE, limit }))).toEqual([
        "limit",
      ]);
    }
  });

  it("trims search and reads a blank term as absent", () => {
    expect(
      requestSchema.safeParse({ ...BASE, search: "  hit  " }).data?.search
    ).toBe("hit");
    const blank = requestSchema.safeParse({ ...BASE, search: "   " });
    expect(blank.success).toBe(true);
    expect(blank.data?.search).toBeUndefined();
  });

  it("caps search at the list's own ceiling, after trimming", () => {
    expect(
      requestSchema.safeParse({
        ...BASE,
        search: ` ${"a".repeat(MAX_SEARCH)} `,
      }).success
    ).toBe(true);
    expect(
      issuePaths(
        requestSchema.safeParse({ ...BASE, search: "a".repeat(MAX_SEARCH + 1) })
      )
    ).toEqual(["search"]);
  });

  it("accepts a base64url cursor and refuses padding, empty, or overlong", () => {
    expect(
      requestSchema.safeParse({ ...BASE, cursor: "aZ09_-" }).data?.cursor
    ).toBe("aZ09_-");
    for (const cursor of [
      "",
      "abc=",
      "a+b",
      "a".repeat(LIST_PAGE_CURSOR_MAX_LENGTH + 1),
    ]) {
      expect([
        ...new Set(issuePaths(requestSchema.safeParse({ ...BASE, cursor }))),
      ]).toEqual(["cursor"]);
    }
    expect(
      requestSchema.safeParse({
        ...BASE,
        cursor: "a".repeat(LIST_PAGE_CURSOR_MAX_LENGTH),
      }).success
    ).toBe(true);
  });

  it("refuses a view outside ListPageView", () => {
    expect(
      issuePaths(requestSchema.safeParse({ ...BASE, view: "tiles" }))
    ).toEqual(["view"]);
  });

  it("bounds groupBy and groupKey lengths", () => {
    const groupBy = "g".repeat(LIST_PAGE_GROUP_PARAM_MAX_LENGTH);
    const groupKey = "k".repeat(LIST_PAGE_GROUP_KEY_MAX_LENGTH);
    expect(
      requestSchema.safeParse({ ...BASE, groupBy, groupKey }).success
    ).toBe(true);
    expect(
      issuePaths(
        requestSchema.safeParse({ ...BASE, groupBy: `${groupBy}g`, groupKey })
      )
    ).toEqual(["groupBy"]);
    expect(
      issuePaths(
        requestSchema.safeParse({ ...BASE, groupBy, groupKey: `${groupKey}k` })
      )
    ).toEqual(["groupKey"]);
    expect(
      issuePaths(requestSchema.safeParse({ ...BASE, groupBy: "", groupKey }))
    ).toEqual(["groupBy"]);
  });

  it("re-validates listQuery as an expression object", () => {
    const listQuery = { version: LIST_QUERY_EXPRESSION_VERSION };
    expect(requestSchema.safeParse({ ...BASE, listQuery }).success).toBe(true);
    const bad = requestSchema.safeParse({
      ...BASE,
      listQuery: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [{ field: "x", operator: ListFilterOperator.IsAnyOf }],
      },
    });
    expect(bad.success).toBe(false);
    expect(issuePaths(bad).every((path) => path.startsWith("listQuery"))).toBe(
      true
    );
  });
});

describe("addListPageRequestIssues", () => {
  it("passes a rows view with no grouping", () => {
    expect(
      requestSchema.safeParse({ ...BASE, view: ListPageView.Rows }).success
    ).toBe(true);
  });

  it("passes a groups view that names groupBy only", () => {
    expect(
      requestSchema.safeParse({
        ...BASE,
        view: ListPageView.Groups,
        groupBy: "repo",
      }).success
    ).toBe(true);
  });

  it("requires groupBy on a groups view", () => {
    expect(
      issuePaths(
        requestSchema.safeParse({ ...BASE, view: ListPageView.Groups })
      )
    ).toEqual(["groupBy"]);
  });

  it("refuses a cursor on a groups view", () => {
    expect(
      issuePaths(
        requestSchema.safeParse({
          ...BASE,
          view: ListPageView.Groups,
          groupBy: "repo",
          cursor: "abc",
        })
      )
    ).toEqual(["cursor"]);
  });

  it("refuses a groupKey on a groups view", () => {
    expect(
      issuePaths(
        requestSchema.safeParse({
          ...BASE,
          view: ListPageView.Groups,
          groupBy: "repo",
          groupKey: "k",
        })
      )
    ).toEqual(["groupKey"]);
  });

  it("requires groupBy beside a groupKey", () => {
    expect(
      issuePaths(requestSchema.safeParse({ ...BASE, groupKey: "k" }))
    ).toEqual(["groupKey"]);
  });

  it("requires groupKey beside groupBy on a rows view, view absent or explicit", () => {
    expect(
      issuePaths(requestSchema.safeParse({ ...BASE, groupBy: "repo" }))
    ).toEqual(["groupKey"]);
    expect(
      issuePaths(
        requestSchema.safeParse({
          ...BASE,
          view: ListPageView.Rows,
          groupBy: "repo",
        })
      )
    ).toEqual(["groupKey"]);
  });

  it("passes a rows-view group member page with a cursor", () => {
    expect(
      requestSchema.safeParse({
        ...BASE,
        groupBy: "repo",
        groupKey: "k",
        cursor: "abc",
      }).success
    ).toBe(true);
  });
});

describe("addListPageSecondaryGroupIssues", () => {
  it("passes with no secondary level", () => {
    expect(secondarySchema.safeParse({ groupBy: "a" }).success).toBe(true);
  });

  it("passes a rows-view cell page naming both keys", () => {
    expect(
      secondarySchema.safeParse({
        groupBy: "a",
        secondaryGroupBy: "b",
        secondaryGroupKey: "k",
      }).success
    ).toBe(true);
  });

  it("passes a groups view naming secondaryGroupBy only", () => {
    expect(
      secondarySchema.safeParse({
        view: ListPageView.Groups,
        groupBy: "a",
        secondaryGroupBy: "b",
      }).success
    ).toBe(true);
  });

  it("requires groupBy beside secondaryGroupBy", () => {
    expect(
      issuePaths(
        secondarySchema.safeParse({
          view: ListPageView.Groups,
          secondaryGroupBy: "b",
        })
      )
    ).toEqual(["secondaryGroupBy"]);
  });

  it("requires secondaryGroupBy to differ from groupBy", () => {
    expect(
      issuePaths(
        secondarySchema.safeParse({
          view: ListPageView.Groups,
          groupBy: "a",
          secondaryGroupBy: "a",
        })
      )
    ).toEqual(["secondaryGroupBy"]);
  });

  it("requires secondaryGroupBy beside secondaryGroupKey", () => {
    expect(
      issuePaths(
        secondarySchema.safeParse({ groupBy: "a", secondaryGroupKey: "k" })
      )
    ).toEqual(["secondaryGroupKey"]);
  });

  it("refuses secondaryGroupKey on a groups view", () => {
    expect(
      issuePaths(
        secondarySchema.safeParse({
          view: ListPageView.Groups,
          groupBy: "a",
          secondaryGroupBy: "b",
          secondaryGroupKey: "k",
        })
      )
    ).toEqual(["secondaryGroupKey"]);
  });

  it("requires secondaryGroupKey beside secondaryGroupBy on a rows view", () => {
    expect(
      issuePaths(
        secondarySchema.safeParse({ groupBy: "a", secondaryGroupBy: "b" })
      )
    ).toEqual(["secondaryGroupKey"]);
  });

  it("bounds the secondary lengths and refuses empty", () => {
    expect(
      issuePaths(
        secondarySchema.safeParse({
          view: ListPageView.Groups,
          groupBy: "a",
          secondaryGroupBy: "b".repeat(LIST_PAGE_GROUP_PARAM_MAX_LENGTH + 1),
        })
      )
    ).toEqual(["secondaryGroupBy"]);
    expect(
      issuePaths(
        secondarySchema.safeParse({
          groupBy: "a",
          secondaryGroupBy: "b",
          secondaryGroupKey: "k".repeat(LIST_PAGE_GROUP_KEY_MAX_LENGTH + 1),
        })
      )
    ).toEqual(["secondaryGroupKey"]);
    expect(
      issuePaths(
        secondarySchema.safeParse({
          groupBy: "a",
          secondaryGroupBy: "b",
          secondaryGroupKey: "",
        })
      )
    ).toEqual(["secondaryGroupKey"]);
  });
});

describe("listPageIncludeAggregatesShape + issues", () => {
  it("reads the literal 'false' as false on a member page", () => {
    const parsed = aggregatesSchema.safeParse({
      groupKey: "k",
      includeAggregates: "false",
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.includeAggregates).toBe(false);
  });

  it("refuses any other includeAggregates spelling", () => {
    expect(
      issuePaths(
        aggregatesSchema.safeParse({ groupKey: "k", includeAggregates: "true" })
      )
    ).toEqual(["includeAggregates"]);
  });

  it("refuses includeAggregates=false off a member page", () => {
    expect(
      issuePaths(aggregatesSchema.safeParse({ includeAggregates: "false" }))
    ).toEqual(["includeAggregates"]);
  });

  it("passes when includeAggregates is absent", () => {
    expect(aggregatesSchema.safeParse({}).success).toBe(true);
  });
});

function customIssues(result: { error?: z.ZodError }) {
  return (result.error?.issues ?? []).map((issue) => ({
    code: issue.code,
    message: issue.message,
    path: issue.path,
  }));
}

const custom = (message: string, path: string) => ({
  code: "custom",
  message,
  path: [path],
});

describe("cross-field issue code, message and path", () => {
  it("reports every request rule with its own message", () => {
    expect(
      customIssues(
        requestSchema.safeParse({
          ...BASE,
          view: ListPageView.Groups,
          cursor: "abc",
          groupKey: "k",
        })
      )
    ).toEqual([
      custom("view=groups requires groupBy", "groupBy"),
      custom(
        "view=groups returns every header at once and takes no cursor",
        "cursor"
      ),
      custom(
        "groupKey pages one group's rows; view=groups returns headers",
        "groupKey"
      ),
      custom("groupKey requires groupBy", "groupKey"),
    ]);
    expect(
      customIssues(requestSchema.safeParse({ ...BASE, groupBy: "repo" }))
    ).toEqual([
      custom(
        "groupBy on a rows view requires the groupKey it pages",
        "groupKey"
      ),
    ]);
  });

  it("reports every secondary rule with its own message", () => {
    expect(
      customIssues(
        secondarySchema.safeParse({
          view: ListPageView.Groups,
          secondaryGroupKey: "k",
        })
      )
    ).toEqual([
      custom(
        "secondaryGroupKey requires secondaryGroupBy",
        "secondaryGroupKey"
      ),
      custom(
        "secondaryGroupKey pages one cell's rows; view=groups returns headers",
        "secondaryGroupKey"
      ),
    ]);
    expect(
      customIssues(
        secondarySchema.safeParse({ groupBy: "a", secondaryGroupBy: "a" })
      )
    ).toEqual([
      custom("secondaryGroupBy must differ from groupBy", "secondaryGroupBy"),
      custom(
        "secondaryGroupBy on a rows view requires the secondaryGroupKey it pages",
        "secondaryGroupKey"
      ),
    ]);
    expect(
      customIssues(
        secondarySchema.safeParse({
          view: ListPageView.Groups,
          secondaryGroupBy: "b",
        })
      )
    ).toEqual([
      custom("secondaryGroupBy requires groupBy", "secondaryGroupBy"),
    ]);
  });

  it("reports the includeAggregates rule with its own message", () => {
    expect(
      customIssues(aggregatesSchema.safeParse({ includeAggregates: "false" }))
    ).toEqual([
      custom(
        "includeAggregates=false requires a group member page",
        "includeAggregates"
      ),
    ]);
  });
});

describe("secondary rules on an empty query", () => {
  it("passes when neither group level is named", () => {
    expect(customIssues(secondarySchema.safeParse({}))).toEqual([]);
  });
});
