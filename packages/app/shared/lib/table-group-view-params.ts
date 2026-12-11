import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingLevel,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import {
  readTableCollapsedGroupParams,
  TABLE_COLLAPSED_GROUP_PARAM,
  type TableCollapsedGroups,
  writeTableCollapsedGroupParams,
} from "./table-collapsed-groups";
import { TABLE_GROUPING_LEVEL_SCHEMA } from "./table-grouping-serialization";

export const TABLE_GROUP_PARAM = "group" as const;
export const TABLE_GROUP_EMPTY_PARAM = "groupEmpty" as const;
const GROUP_LEVEL_ORDER_SEPARATOR = ":";
const GROUP_ORDER_SCHEMA = TABLE_GROUPING_LEVEL_SCHEMA.shape.order;

function readGroupLevelParams(
  params: Pick<URLSearchParams, "getAll">,
  isGroupableField: (field: string) => boolean
): LinkedTableGroupView | null {
  const levels = params.getAll(TABLE_GROUP_PARAM);
  if (levels.length === 0 || levels.length > 2) {
    return null;
  }
  const emptyLevels = params.getAll(TABLE_GROUP_EMPTY_PARAM);
  const primary = parseGroupLevel(levels[0], isGroupableField, emptyLevels[0]);
  const secondary =
    levels[1] === undefined
      ? EMPTY_TABLE_GROUPING.secondary
      : parseGroupLevel(levels[1], isGroupableField, emptyLevels[1]);
  if (
    primary === null ||
    secondary === null ||
    primary.fieldId === secondary.fieldId
  ) {
    return null;
  }
  const grouping = { primary, secondary };
  return {
    grouping,
    collapsedGroups: readTableCollapsedGroupParams(params, grouping),
  };
}

function writeGroupLevelParams(
  params: URLSearchParams,
  grouping: TableGroupingState,
  collapsedGroups: Readonly<TableCollapsedGroups>
): void {
  params.delete(TABLE_GROUP_PARAM);
  params.delete(TABLE_GROUP_EMPTY_PARAM);
  writeTableCollapsedGroupParams(params, grouping, collapsedGroups);
  if (grouping.primary.fieldId === null) {
    return;
  }
  const levels = [grouping.primary, grouping.secondary].filter(
    (level) => level.fieldId !== null
  );
  const carriesEmpty = levels.some((level) => level.showEmptyGroups);
  for (const level of levels) {
    params.append(
      TABLE_GROUP_PARAM,
      `${encodeURIComponent(level.fieldId ?? "")}${GROUP_LEVEL_ORDER_SEPARATOR}${level.order}`
    );
    if (carriesEmpty) {
      params.append(TABLE_GROUP_EMPTY_PARAM, String(level.showEmptyGroups));
    }
  }
}

type LinkedTableGroupView = {
  grouping: TableGroupingState;
  collapsedGroups: TableCollapsedGroups;
};
function parseGroupLevel(
  raw: string | undefined,
  isGroupableField: (field: string) => boolean,
  showEmpty: string | undefined
): TableGroupingLevel | null {
  if (raw === undefined) {
    return null;
  }
  const [encodedField, order = TableGroupOrder.Custom, ...rest] = raw.split(
    GROUP_LEVEL_ORDER_SEPARATOR
  );
  let fieldId: string;
  try {
    fieldId = decodeURIComponent(encodedField);
  } catch {
    return null;
  }
  const parsedOrder = GROUP_ORDER_SCHEMA.safeParse(order);
  if (rest.length > 0 || !isGroupableField(fieldId) || !parsedOrder.success) {
    return null;
  }
  return {
    fieldId,
    order: parsedOrder.data,
    showEmptyGroups: showEmpty === "true",
  };
}

export type TableGroupLinkGrammar = {
  readonly params: readonly string[];
  read(
    params: Pick<URLSearchParams, "get" | "getAll">,
    isGroupableField: (field: string) => boolean,
    resting: TableGroupingState
  ): LinkedTableGroupView | null;
  write(
    params: URLSearchParams,
    grouping: TableGroupingState,
    collapsedGroups: Readonly<TableCollapsedGroups>,
    resting: TableGroupingState
  ): void;
};

export const TABLE_GROUP_LEVEL_LINK: TableGroupLinkGrammar = {
  params: [
    TABLE_GROUP_PARAM,
    TABLE_GROUP_EMPTY_PARAM,
    TABLE_COLLAPSED_GROUP_PARAM,
  ],
  read: (params, isGroupableField) =>
    readGroupLevelParams(params, isGroupableField),
  write: (params, grouping, collapsedGroups) =>
    writeGroupLevelParams(params, grouping, collapsedGroups),
};
