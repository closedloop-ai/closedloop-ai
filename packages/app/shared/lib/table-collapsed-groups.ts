import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import { collectCollapsedGroupKeys } from "@repo/design-system/lib/grid-table-v2-rows";
import type {
  GridTableV2Group,
  GridTableV2Props,
} from "@repo/design-system/lib/grid-table-v2-types";
import { z } from "zod";

export type TableCollapsedGroups = Record<string, string[]>;

export const EMPTY_TABLE_COLLAPSED_GROUPS: TableCollapsedGroups = {};

export const MAX_COLLAPSED_GROUP_KEYS_PER_AXIS = 64;

const AXIS_SEPARATOR = "|";

export function tableGroupingAxisKey(
  grouping: TableGroupingState
): string | null {
  const primary = grouping.primary.fieldId;
  if (primary === null) {
    return null;
  }
  return `${primary}${AXIS_SEPARATOR}${grouping.secondary.fieldId ?? ""}`;
}

export const PERSISTED_COLLAPSED_GROUPS_SCHEMA = z
  .preprocess(cleanCollapsedGroups, z.record(z.string(), z.array(z.string())))
  .catch({})
  .default({});

export function cleanCollapsedGroupKeys(value: unknown): string[] {
  const list = UNKNOWN_LIST_SCHEMA.safeParse(value);
  if (!list.success) {
    return [];
  }
  const keys = new Set<string>();
  for (const entry of list.data) {
    const key = STRING_SCHEMA.safeParse(entry);
    if (key.success) {
      keys.delete(key.data);
      keys.add(key.data);
    }
  }
  return [...keys].slice(-MAX_COLLAPSED_GROUP_KEYS_PER_AXIS);
}

export function collapsedGroupsEqual(
  a: Readonly<TableCollapsedGroups>,
  b: Readonly<TableCollapsedGroups>
): boolean {
  const axes = new Set([...nonEmptyAxes(a), ...nonEmptyAxes(b)]);
  for (const axis of axes) {
    const left = new Set(a[axis] ?? []);
    const right = new Set(b[axis] ?? []);
    if (left.size !== right.size) {
      return false;
    }
    for (const key of left) {
      if (!right.has(key)) {
        return false;
      }
    }
  }
  return true;
}

export function renderedTableGroupKeys<T>(
  groups: readonly GridTableV2Group<T>[]
): Set<string> {
  return collectCollapsedGroupKeys(groups, () => true);
}

export type RenderedTableBands = {
  renderedKeys: ReadonlySet<string>;
  isCompletePopulation: boolean;
};

export function nextCollapsedGroups(
  current: Readonly<TableCollapsedGroups>,
  axisKey: string,
  groupKey: string,
  collapsed: boolean,
  bands: RenderedTableBands
): TableCollapsedGroups {
  const carried = (current[axisKey] ?? []).filter(
    (key) =>
      key !== groupKey &&
      (!bands.isCompletePopulation || bands.renderedKeys.has(key))
  );
  const keys = collapsed ? [...carried, groupKey] : carried;
  const capped = keys.slice(-MAX_COLLAPSED_GROUP_KEYS_PER_AXIS);
  const others = Object.entries(current).filter(([axis]) => axis !== axisKey);
  return Object.fromEntries(
    capped.length === 0 ? others : [...others, [axisKey, capped]]
  );
}

export function tableGroupCollapsePort<T>(input: {
  collapsedGroups: Readonly<TableCollapsedGroups> | undefined;
  grouping: TableGroupingState;
  groups: readonly GridTableV2Group<T>[] | undefined;
  isCompletePopulation: boolean;
  onCollapsedGroupsChange: ((next: TableCollapsedGroups) => void) | undefined;
}): GridTableV2Props<T>["groupCollapse"] {
  const { collapsedGroups, groups, onCollapsedGroupsChange } = input;
  const axisKey = tableGroupingAxisKey(input.grouping);
  if (
    !(collapsedGroups && onCollapsedGroupsChange && groups) ||
    axisKey === null
  ) {
    return;
  }
  const collapsed = new Set(collapsedGroups[axisKey] ?? []);
  return {
    isCollapsed: (groupKey) => collapsed.has(groupKey),
    setCollapsed: (groupKey, isCollapsed) =>
      onCollapsedGroupsChange(
        nextCollapsedGroups(collapsedGroups, axisKey, groupKey, isCollapsed, {
          isCompletePopulation: input.isCompletePopulation,
          renderedKeys: renderedTableGroupKeys(groups),
        })
      ),
  };
}

export function overlayLinkedCollapsedGroups(
  stored: Readonly<TableCollapsedGroups>,
  linked: {
    collapsedGroups: Readonly<TableCollapsedGroups>;
    grouping: TableGroupingState;
  }
): TableCollapsedGroups {
  const axisKey = tableGroupingAxisKey(linked.grouping);
  const others = Object.entries(stored).filter(([axis]) => axis !== axisKey);
  const linkedKeys =
    axisKey === null ? [] : (linked.collapsedGroups[axisKey] ?? []);
  return Object.fromEntries(
    axisKey === null || linkedKeys.length === 0
      ? others
      : [...others, [axisKey, linkedKeys]]
  );
}

function nonEmptyAxes(record: Readonly<TableCollapsedGroups>): string[] {
  return Object.keys(record).filter((axis) => (record[axis]?.length ?? 0) > 0);
}

function cleanCollapsedGroups(value: unknown): TableCollapsedGroups {
  const record = UNKNOWN_RECORD_SCHEMA.safeParse(value);
  if (!record.success) {
    return {};
  }
  const cleaned: TableCollapsedGroups = {};
  let axes = 0;
  for (const [axis, keys] of Object.entries(record.data)) {
    if (!axis.includes(AXIS_SEPARATOR)) {
      continue;
    }
    const clean = cleanCollapsedGroupKeys(keys);
    if (clean.length === 0) {
      continue;
    }
    cleaned[axis] = clean;
    axes += 1;
    if (axes === MAX_COLLAPSED_GROUP_KEYS_PER_AXIS) {
      break;
    }
  }
  return cleaned;
}

const STRING_SCHEMA = z.string();
const UNKNOWN_LIST_SCHEMA = z.array(z.unknown());
const UNKNOWN_RECORD_SCHEMA = z.record(z.string(), z.unknown());

export const TABLE_COLLAPSED_GROUP_PARAM = "collapsed" as const;

export function readTableCollapsedGroupParams(
  params: Pick<URLSearchParams, "getAll">,
  grouping: TableGroupingState
): TableCollapsedGroups {
  const axis = tableGroupingAxisKey(grouping);
  const keys = cleanCollapsedGroupKeys(
    params.getAll(TABLE_COLLAPSED_GROUP_PARAM)
  );
  return axis !== null && keys.length > 0 ? { [axis]: keys } : {};
}

export function writeTableCollapsedGroupParams(
  params: URLSearchParams,
  grouping: TableGroupingState,
  collapsedGroups: Readonly<TableCollapsedGroups>
): void {
  params.delete(TABLE_COLLAPSED_GROUP_PARAM);
  const axis = tableGroupingAxisKey(grouping);
  if (axis === null) {
    return;
  }
  for (const key of collapsedGroups[axis] ?? []) {
    params.append(TABLE_COLLAPSED_GROUP_PARAM, key);
  }
}
