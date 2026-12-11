import type { TableGroupingLevel } from "@repo/design-system/components/ui/table-toolbar-model";
import {
  readTableCollapsedGroupParams,
  TABLE_COLLAPSED_GROUP_PARAM,
  writeTableCollapsedGroupParams,
} from "./table-collapsed-groups";
import {
  TABLE_GROUP_PARAM,
  type TableGroupLinkGrammar,
} from "./table-group-view-params";
import { TABLE_GROUPING_LEVEL_SCHEMA } from "./table-grouping-serialization";

export const TABLE_GROUP_SPLIT_LINK: TableGroupLinkGrammar = {
  params: [
    TABLE_GROUP_PARAM,
    "groupOrder",
    "subgroup",
    "subgroupOrder",
    "emptyGroups",
    "emptySubgroups",
    TABLE_COLLAPSED_GROUP_PARAM,
  ],
  read: (params, isGroupableField, resting) => {
    const primary = readLevel(params, PRIMARY, resting.primary);
    const secondary = readLevel(params, SECONDARY, resting.secondary);
    const honoured = (level: TableGroupingLevel) =>
      level.fieldId === null || isGroupableField(level.fieldId);
    if (!(honoured(primary) && honoured(secondary))) {
      return null;
    }
    const grouping = { primary, secondary };
    return {
      collapsedGroups: readTableCollapsedGroupParams(params, grouping),
      grouping,
    };
  },
  write: (params, grouping, collapsedGroups, resting) => {
    writeLevel(params, PRIMARY, grouping.primary, resting.primary);
    writeLevel(params, SECONDARY, grouping.secondary, resting.secondary);
    writeTableCollapsedGroupParams(params, grouping, collapsedGroups);
  },
};

type LevelParams = {
  readonly field: string;
  readonly order: string;
  readonly empty: string;
};

const PRIMARY: LevelParams = {
  empty: "emptyGroups",
  field: TABLE_GROUP_PARAM,
  order: "groupOrder",
};
const SECONDARY: LevelParams = {
  empty: "emptySubgroups",
  field: "subgroup",
  order: "subgroupOrder",
};
const UNGROUPED = "none";
const ORDER_SCHEMA = TABLE_GROUPING_LEVEL_SCHEMA.shape.order;

function readLevel(
  params: Pick<URLSearchParams, "get">,
  names: LevelParams,
  resting: TableGroupingLevel
): TableGroupingLevel {
  const field = params.get(names.field);
  const order = ORDER_SCHEMA.safeParse(params.get(names.order));
  const empty = params.get(names.empty);
  return {
    fieldId: field === null ? resting.fieldId : linkedField(field),
    order: order.success ? order.data : resting.order,
    showEmptyGroups:
      empty === "true" || empty === "false"
        ? empty === "true"
        : resting.showEmptyGroups,
  };
}

function linkedField(field: string): string | null {
  return field === UNGROUPED ? null : field;
}

function writeLevel(
  params: URLSearchParams,
  names: LevelParams,
  level: TableGroupingLevel,
  resting: TableGroupingLevel
): void {
  setUnlessResting(
    params,
    names.field,
    level.fieldId ?? UNGROUPED,
    resting.fieldId ?? UNGROUPED
  );
  setUnlessResting(params, names.order, level.order, resting.order);
  setUnlessResting(
    params,
    names.empty,
    String(level.showEmptyGroups),
    String(resting.showEmptyGroups)
  );
}

function setUnlessResting(
  params: URLSearchParams,
  name: string,
  value: string,
  resting: string
): void {
  if (value === resting) {
    params.delete(name);
  } else {
    params.set(name, value);
  }
}
