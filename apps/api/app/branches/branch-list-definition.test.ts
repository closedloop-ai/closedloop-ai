import { BranchStatus } from "@repo/api/src/types/branch";
import { DEFAULT_BRANCH_STATUS_ORDERING } from "@repo/api/src/types/branch-status-order";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFilterClause,
  ListFilterOperator,
  type ListQueryExpression,
  ListQueryRefusal,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { BranchListField } from "@repo/api/src/types/list-query-fields";
import { describe, expect, it } from "vitest";
import {
  branchListDefinition,
  splitBranchListDateWindows,
} from "./branch-list-definition";
import { BRANCH_LOC_MAX_VALUE } from "./branch-list-query";

const NOW = new Date("2026-08-20T12:00:00.000Z");
const STATUS_CLAUSE: ListFilterClause = {
  field: BranchListField.Status,
  operator: ListFilterOperator.IsAnyOf,
  values: [BranchStatus.Open],
};
const RANGE_CLAUSE: ListFilterClause = {
  field: BranchListField.LastActivity,
  operator: ListFilterOperator.IsAnyOf,
  values: ["today"],
};

function windowClause(
  min?: number | string,
  max?: number | string
): ListFilterClause {
  return {
    field: BranchListField.LastActivity,
    operator: ListFilterOperator.IsBetween,
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
    includeEmpty: true,
  };
}

function definition() {
  return branchListDefinition(
    {
      organizationId: "org-1",
      statusOrdering: DEFAULT_BRANCH_STATUS_ORDERING,
      windows: [],
    },
    NOW
  );
}

describe("splitBranchListDateWindows", () => {
  it("moves every last-activity window into scope and leaves the other clauses, the range clause included, in order", () => {
    const sorts = [
      { field: BranchListField.Name, direction: ListSortDirection.Asc },
    ];

    expect(
      splitBranchListDateWindows({
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          STATUS_CLAUSE,
          windowClause("2026-08-01T00:00:00.000Z", "2026-08-20T00:00:00.000Z"),
          RANGE_CLAUSE,
          windowClause("2026-08-10T00:00:00.000Z"),
        ],
        sorts,
      })
    ).toEqual({
      ok: true,
      expression: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [STATUS_CLAUSE, RANGE_CLAUSE],
        sorts,
      },
      windows: [
        {
          startDate: "2026-08-01T00:00:00.000Z",
          endDate: "2026-08-20T00:00:00.000Z",
        },
        { startDate: "2026-08-10T00:00:00.000Z" },
      ],
    });
  });

  it("returns an expression without filters unchanged, with no windows", () => {
    const expression: ListQueryExpression = {
      version: LIST_QUERY_EXPRESSION_VERSION,
    };

    expect(splitBranchListDateWindows(expression)).toEqual({
      ok: true,
      expression,
      windows: [],
    });
  });

  it("reads a numeric window bound as epoch milliseconds, the way pageMode=server coerces it", () => {
    expect(
      splitBranchListDateWindows({
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [windowClause(0, 1_796_083_200_000)],
      })
    ).toMatchObject({
      ok: true,
      windows: [
        {
          startDate: "1970-01-01T00:00:00.000Z",
          endDate: "2026-12-01T00:00:00.000Z",
        },
      ],
    });
  });

  it("refuses a numeric window bound past the last representable instant", () => {
    expect(
      splitBranchListDateWindows({
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [windowClause(8_640_000_000_000_001)],
      })
    ).toMatchObject({
      ok: false,
      refused: { code: ListQueryRefusal.Malformed },
    });
  });

  it("refuses a window bound that is not an instant instead of dropping the window", () => {
    expect(
      splitBranchListDateWindows({
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [STATUS_CLAUSE, windowClause("not-a-date")],
      })
    ).toEqual({
      ok: false,
      refused: {
        code: ListQueryRefusal.Malformed,
        details: {
          field: BranchListField.LastActivity,
          operator: ListFilterOperator.IsBetween,
        },
      },
    });
  });
});

describe("branchListDefinition", () => {
  it("defaults to last activity descending and breaks ties on the row id ascending, with no trailing sort", () => {
    const { defaultSorts, trailingSorts, tiebreak } = definition();

    expect({
      defaultSorts,
      trailingSorts,
      tiebreakDirection: tiebreak.direction,
    }).toEqual({
      defaultSorts: [
        {
          field: BranchListField.LastActivity,
          direction: ListSortDirection.Desc,
        },
      ],
      trailingSorts: [],
      tiebreakDirection: ListSortDirection.Asc,
    });
  });

  it("sorts every field but Tags, filters every field but Sessions, and counts facets for every filterable field but Changes", () => {
    const { fields } = definition();
    const having = (key: "facet" | "filter" | "sort") =>
      Object.values(BranchListField).filter(
        (field) => fields[field]?.[key] !== undefined
      );

    expect({
      unsortable: Object.values(BranchListField).filter(
        (field) => fields[field]?.sort === undefined
      ),
      unfilterable: Object.values(BranchListField).filter(
        (field) => fields[field]?.filter === undefined
      ),
      faceted: having("facet"),
    }).toEqual({
      unsortable: [BranchListField.Tags],
      unfilterable: [BranchListField.Sessions],
      faceted: Object.values(BranchListField).filter(
        (field) =>
          field !== BranchListField.Sessions &&
          field !== BranchListField.Changes
      ),
    });
  });

  it.each([
    ["a non-numeric bound", { min: "abc" }],
    ["a negative bound", { min: -1 }],
    ["a fractional bound", { max: 1.5 }],
    ["a blank bound", { max: " " }],
    [
      "a bound past the ceiling pageMode=server accepts",
      { max: BRANCH_LOC_MAX_VALUE + 1 },
    ],
  ])("refuses a Changes range with %s", (_name, bounds) => {
    const result = definition().fields[BranchListField.Changes]?.filter?.({
      field: BranchListField.Changes,
      operator: ListFilterOperator.IsBetween,
      ...bounds,
    });

    expect(result).toEqual({
      ok: false,
      refused: {
        code: ListQueryRefusal.Malformed,
        details: {
          field: BranchListField.Changes,
          operator: ListFilterOperator.IsBetween,
        },
      },
    });
  });

  it("accepts a Changes range with integer bounds", () => {
    const result = definition().fields[BranchListField.Changes]?.filter?.({
      field: BranchListField.Changes,
      operator: ListFilterOperator.IsBetween,
      min: 0,
      max: String(BRANCH_LOC_MAX_VALUE),
    });

    expect(result?.ok).toBe(true);
  });

  it("refuses a last-activity window that reaches the field instead of applying it as a range", () => {
    const result = definition().fields[BranchListField.LastActivity]?.filter?.(
      windowClause("2026-08-01T00:00:00.000Z")
    );

    expect(result).toMatchObject({
      ok: false,
      refused: { code: ListQueryRefusal.UnsupportedOperator },
    });
  });
});
