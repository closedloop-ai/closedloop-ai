import { EMPTY_TABLE_COLLAPSED_GROUPS } from "@repo/app/shared/lib/table-collapsed-groups";
import { TABLE_GROUP_SPLIT_LINK } from "@repo/app/shared/lib/table-group-split-link";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingLevel,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { describe, expect, it } from "vitest";

function level(
  fieldId: string | null,
  order: TableGroupOrder = TableGroupOrder.Custom,
  showEmptyGroups = false
): TableGroupingLevel {
  return { fieldId, order, showEmptyGroups };
}

function state(
  primary: TableGroupingLevel,
  secondary: TableGroupingLevel = EMPTY_TABLE_GROUPING.secondary
): TableGroupingState {
  return { primary, secondary };
}

function written(
  grouping: TableGroupingState,
  resting: TableGroupingState,
  existing = ""
): string {
  const params = new URLSearchParams(existing);
  TABLE_GROUP_SPLIT_LINK.write(
    params,
    grouping,
    EMPTY_TABLE_COLLAPSED_GROUPS,
    resting
  );
  return params.toString();
}

function readGrouping(query: string, resting: TableGroupingState) {
  return TABLE_GROUP_SPLIT_LINK.read(
    new URLSearchParams(query),
    () => true,
    resting
  )?.grouping;
}

const RESTS_BY_STATUS = state(level("status"));

describe("TABLE_GROUP_SPLIT_LINK resting omission", () => {
  it("writes no param for a grouping at rest, and clears one a link left", () => {
    expect(written(RESTS_BY_STATUS, RESTS_BY_STATUS)).toBe("");
    expect(
      written(
        RESTS_BY_STATUS,
        RESTS_BY_STATUS,
        "group=owner&groupOrder=desc&emptyGroups=true"
      )
    ).toBe("");
  });

  it("writes group=none only when the list rests grouped", () => {
    expect(written(EMPTY_TABLE_GROUPING, RESTS_BY_STATUS)).toBe("group=none");
    expect(written(EMPTY_TABLE_GROUPING, EMPTY_TABLE_GROUPING)).toBe("");
  });

  it("writes each property apart, and only the ones off rest", () => {
    expect(
      written(
        state(level("status", TableGroupOrder.Descending)),
        RESTS_BY_STATUS
      )
    ).toBe("groupOrder=desc");
    expect(
      written(
        state(level("status", TableGroupOrder.Custom, true)),
        RESTS_BY_STATUS
      )
    ).toBe("emptyGroups=true");
    expect(
      written(
        state(level("status"), {
          ...EMPTY_TABLE_GROUPING.secondary,
          fieldId: "owner",
        }),
        RESTS_BY_STATUS
      )
    ).toBe("subgroup=owner");
  });

  it("reads a param a link leaves out as the resting value, and group=none as ungrouped", () => {
    expect(readGrouping("groupOrder=desc", RESTS_BY_STATUS)).toEqual(
      state(level("status", TableGroupOrder.Descending))
    );
    expect(readGrouping("group=none", RESTS_BY_STATUS)).toEqual(
      EMPTY_TABLE_GROUPING
    );
  });
});
