import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { describe, expect, it } from "vitest";
import { tableGroupingAxisKey } from "../../lib/table-collapsed-groups";
import {
  collapsedGroupsField,
  groupingField,
  groupingUnit,
} from "../remembered-grouping";

const isGroupableField = (field: string) =>
  field === "status" || field === "owner";
const FIELDS = {
  collapsedGroups: collapsedGroupsField(),
  grouping: groupingField({ isGroupableField }),
};
const UNIT = groupingUnit<typeof FIELDS>({ isGroupableField });

const BY_STATUS: TableGroupingState = {
  primary: {
    fieldId: "status",
    order: TableGroupOrder.Descending,
    showEmptyGroups: true,
  },
  secondary: EMPTY_TABLE_GROUPING.secondary,
};
const STATUS_AXIS = tableGroupingAxisKey(BY_STATUS) ?? "";

describe("remembered grouping", () => {
  it("drops a stored level naming a field the list no longer groups by (FEA-720)", () => {
    const withRetiredSub = {
      primary: BY_STATUS.primary,
      secondary: {
        fieldId: "retired",
        order: TableGroupOrder.Ascending,
        showEmptyGroups: false,
      },
    };
    expect(FIELDS.grouping.parse(withRetiredSub)).toEqual(BY_STATUS);
    expect(
      FIELDS.grouping.parse({
        ...withRetiredSub,
        primary: { ...BY_STATUS.primary, fieldId: "retired" },
      })
    ).toBeUndefined();
    expect(FIELDS.collapsedGroups.parse(["a"])).toBeUndefined();
  });

  it("rests at a list's own default, and a retired sub-level falls back to its sub-level", () => {
    const resting: TableGroupingState = {
      primary: { ...EMPTY_TABLE_GROUPING.primary, showEmptyGroups: true },
      secondary: { ...EMPTY_TABLE_GROUPING.secondary, showEmptyGroups: true },
    };
    const field = groupingField({ default: resting, isGroupableField });
    expect(field.default).toEqual(resting);
    expect(
      field.parse({
        primary: BY_STATUS.primary,
        secondary: { ...resting.secondary, fieldId: "retired" },
      })
    ).toEqual({ primary: BY_STATUS.primary, secondary: resting.secondary });
  });

  it("links the grouping, show empty groups and the bands, and reads them back", () => {
    const params = new URLSearchParams("page=2");
    UNIT.url?.write(params, {
      collapsedGroups: { [STATUS_AXIS]: ["done"] },
      grouping: BY_STATUS,
    });
    expect(params.get("groupEmpty")).toBe("true");
    expect(UNIT.url?.read(params)).toEqual({
      collapsedGroups: { [STATUS_AXIS]: ["done"] },
      grouping: BY_STATUS,
    });
  });

  it("lays a linked axis's bands over the stored ones for other axes", () => {
    const stored = { owner: ["Alex"] };
    expect(
      UNIT.url?.overlay?.(
        { collapsedGroups: { [STATUS_AXIS]: ["done"] }, grouping: BY_STATUS },
        { collapsedGroups: stored, grouping: EMPTY_TABLE_GROUPING }
      )?.collapsedGroups
    ).toEqual({ ...stored, [STATUS_AXIS]: ["done"] });
  });
});
