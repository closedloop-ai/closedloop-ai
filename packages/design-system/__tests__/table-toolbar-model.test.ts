import {
  appendTableSort,
  countActiveGroupingLevels,
  EMPTY_TABLE_GROUPING,
  moveTableSort,
  removePrimaryGroupingLevel,
  removeTableSort,
  replaceTableSortField,
  resolveFieldLabel,
  setPrimaryGroupingField,
  setPrimaryTableSort,
  setTableSortDirection,
  swapGroupingLevels,
  type TableGroupingState,
  TableGroupOrder,
} from "@closedloop-ai/design-system/components/ui/table-toolbar-model";
import { describe, expect, it } from "vitest";

const STATUS_THEN_OWNER: TableGroupingState = {
  primary: {
    fieldId: "status",
    order: TableGroupOrder.Descending,
    showEmptyGroups: true,
  },
  secondary: {
    fieldId: "owner",
    order: TableGroupOrder.Ascending,
    showEmptyGroups: false,
  },
};

const STATUS_ONLY: TableGroupingState = {
  primary: STATUS_THEN_OWNER.primary,
  secondary: EMPTY_TABLE_GROUPING.secondary,
};

describe("countActiveGroupingLevels", () => {
  it.each([
    ["nothing grouped", EMPTY_TABLE_GROUPING, 0],
    ["one level", STATUS_ONLY, 1],
    ["two levels", STATUS_THEN_OWNER, 2],
  ])("counts %s", (_label, grouping, expected) => {
    expect(countActiveGroupingLevels(grouping)).toBe(expected);
  });
});

describe("removePrimaryGroupingLevel", () => {
  it("promotes the secondary level into the primary slot", () => {
    const next = removePrimaryGroupingLevel(STATUS_THEN_OWNER);

    expect(next.primary).toEqual(STATUS_THEN_OWNER.secondary);
    expect(next.secondary.fieldId).toBeNull();
  });

  it("carries the promoted level's order rather than resetting it", () => {
    const next = removePrimaryGroupingLevel({
      ...STATUS_THEN_OWNER,
      secondary: {
        fieldId: "owner",
        order: TableGroupOrder.Descending,
        showEmptyGroups: true,
      },
    });

    expect(next.primary.order).toBe(TableGroupOrder.Descending);
    expect(next.primary.showEmptyGroups).toBe(true);
  });

  it("ungroups when there is no secondary level to promote", () => {
    expect(removePrimaryGroupingLevel(STATUS_ONLY).primary.fieldId).toBeNull();
  });
});

describe("setPrimaryGroupingField", () => {
  it("drops the secondary level when the two would collide", () => {
    const next = setPrimaryGroupingField(STATUS_THEN_OWNER, "owner");

    expect(next.primary.fieldId).toBe("owner");
    expect(next.secondary.fieldId).toBeNull();
  });

  it("leaves a non-colliding secondary level alone", () => {
    const next = setPrimaryGroupingField(STATUS_THEN_OWNER, "priority");

    expect(next.primary.fieldId).toBe("priority");
    expect(next.secondary).toEqual(STATUS_THEN_OWNER.secondary);
  });

  it("clears both levels when the primary field is cleared", () => {
    expect(setPrimaryGroupingField(STATUS_THEN_OWNER, null)).toEqual(
      EMPTY_TABLE_GROUPING
    );
  });
});

describe("swapGroupingLevels", () => {
  it("exchanges the levels with their order and empty-group settings", () => {
    const next = swapGroupingLevels(STATUS_THEN_OWNER);

    expect(next.primary).toEqual(STATUS_THEN_OWNER.secondary);
    expect(next.secondary).toEqual(STATUS_THEN_OWNER.primary);
  });

  it("is a no-op with only one level", () => {
    expect(swapGroupingLevels(STATUS_ONLY)).toEqual(STATUS_ONLY);
  });
});

describe("resolveFieldLabel", () => {
  const OPTIONS = [
    { id: "status", label: "Status" },
    { id: "owner", label: "Owner" },
  ];

  it("resolves a known field", () => {
    expect(resolveFieldLabel(OPTIONS, "owner", "None")).toBe("Owner");
  });

  it("falls back for no selection", () => {
    expect(resolveFieldLabel(OPTIONS, null, "None")).toBe("None");
  });

  it("falls back for a field that is no longer an option", () => {
    expect(resolveFieldLabel(OPTIONS, "retired-column", "None")).toBe("None");
  });
});

describe("ordered table sorts", () => {
  const SORTS = [
    { fieldId: "status", direction: "asc" as const },
    { fieldId: "owner", direction: "desc" as const },
  ];

  it("appends a unique secondary sort without replacing the primary", () => {
    expect(appendTableSort(SORTS, "updated", "desc")).toEqual([
      ...SORTS,
      { fieldId: "updated", direction: "desc" },
    ]);
    expect(appendTableSort(SORTS, "status")).toEqual(SORTS);
  });

  it("updates and removes one clause without disturbing precedence", () => {
    expect(setTableSortDirection(SORTS, "owner", "asc")).toEqual([
      SORTS[0],
      { fieldId: "owner", direction: "asc" },
    ]);
    expect(removeTableSort(SORTS, "status")).toEqual([SORTS[1]]);
  });

  it("promotes a header-selected field while retaining secondary clauses", () => {
    expect(setPrimaryTableSort(SORTS, "owner", "asc")).toEqual([
      { fieldId: "owner", direction: "asc" },
      SORTS[0],
    ]);
  });
});

describe("ISS-14519 sort rule editing", () => {
  const RULES = [
    { direction: "asc", fieldId: "status" },
    { direction: "desc", fieldId: "owner" },
    { direction: "asc", fieldId: "updated" },
  ] as const;

  it("re-points a rule at a new field and keeps its direction and place", () => {
    expect(replaceTableSortField(RULES, 1, "priority")).toEqual([
      RULES[0],
      { direction: "desc", fieldId: "priority" },
      RULES[2],
    ]);
  });

  it("applies a fresh selection's direction when one is given", () => {
    expect(replaceTableSortField(RULES, 1, "priority", "asc")).toEqual([
      RULES[0],
      { direction: "asc", fieldId: "priority" },
      RULES[2],
    ]);
  });

  it("drops the other rule that already used the chosen field", () => {
    expect(replaceTableSortField(RULES, 0, "updated")).toEqual([
      { direction: "asc", fieldId: "updated" },
      RULES[1],
    ]);
  });

  it("leaves the rules alone for an index past the end", () => {
    expect(replaceTableSortField(RULES, 5, "priority")).toEqual([...RULES]);
  });

  it("moves a rule up or down, shifting the rules between", () => {
    expect(moveTableSort(RULES, 2, 0)).toEqual([RULES[2], RULES[0], RULES[1]]);
    expect(moveTableSort(RULES, 0, 2)).toEqual([RULES[1], RULES[2], RULES[0]]);
  });

  it("leaves the rules alone for a move out of range", () => {
    expect(moveTableSort(RULES, 4, 0)).toEqual([...RULES]);
    expect(moveTableSort(RULES, 0, 9)).toEqual([...RULES]);
  });
});
