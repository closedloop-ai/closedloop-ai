import type { Priority } from "@repo/api/src/types/common";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import type { GridTableV2Group } from "@repo/design-system/lib/grid-table-v2-types";
import {
  isPriorityValue,
  PRIORITY_LABEL_NONE,
  PRIORITY_LABELS,
  PRIORITY_VALUES_HIGHEST_FIRST,
  type PriorityValue,
} from "@repo/design-system/lib/vocabulary/priority-order";
import { BULK_PRIORITY_ACTION_LABEL } from "../bulk-actions/bulk-selection-copy";
import {
  confirmMixedDrop,
  type MixedDropConfirm,
} from "../bulk-actions/mixed-drop";
import type { ArtifactBulkRow } from "../bulk-actions/registry";
import type { ProductGridRowDrag } from "../components/product-grid-table-v2";
import type { ArtifactPriorityMutationVariables } from "../hooks/use-artifact-priority-mutation";
import type { ArtifactPrioritySupport } from "./artifact-priority-ownership";
import { reportFirstFailure } from "./report-first-failure";

export function priorityFromGroupKey(
  key: string,
  allowsUnset: boolean
): PriorityValue | null | undefined {
  if (isPriorityValue(key)) {
    return key;
  }
  const byLabel = PRIORITY_VALUES_HIGHEST_FIRST.find(
    (value) => PRIORITY_LABELS[value] === key
  );
  if (byLabel) {
    return byLabel;
  }
  if (key === ARTIFACT_GROUP_NO_VALUE || key === PRIORITY_LABEL_NONE) {
    return allowsUnset ? null : undefined;
  }
  return undefined;
}

export type PriorityRow = { priority?: Priority | null };

export function priorityOfBand<T extends PriorityRow>(
  band: GridTableV2Group<T>,
  allowsUnset: boolean
): Priority | null | undefined {
  const byKey = priorityFromGroupKey(band.key, allowsUnset);
  if (byKey !== undefined || isPriorityBandKey(band.key)) {
    return byKey;
  }
  const rows = bandRows(band);
  const shared = rows[0]?.priority;
  if (shared === undefined || rows.some((row) => row.priority !== shared)) {
    return undefined;
  }
  if (shared === null) {
    return allowsUnset ? null : undefined;
  }
  return shared;
}

function isPriorityBandKey(key: string): boolean {
  return priorityFromGroupKey(key, true) !== undefined;
}

export const PriorityGroupLevel = {
  Primary: "primary",
  Secondary: "secondary",
} as const;
export type PriorityGroupLevel =
  (typeof PriorityGroupLevel)[keyof typeof PriorityGroupLevel];

export function withPriorityDropTargets<T extends PriorityRow>(
  groups: GridTableV2Group<T>[] | undefined,
  level: PriorityGroupLevel,
  allowsUnset: boolean,
  otherLevel: OtherLevelDrops = OtherLevelDrops.Refuse
): GridTableV2Group<T>[] | undefined {
  const droppable = (
    band: GridTableV2Group<T>,
    bandLevel: PriorityGroupLevel
  ) => {
    if (bandLevel === level) {
      return priorityOfBand(band, allowsUnset) !== undefined;
    }
    return otherLevel === OtherLevelDrops.Keep && band.droppable !== false;
  };
  return groups?.map((group) => ({
    ...group,
    droppable: droppable(group, PriorityGroupLevel.Primary),
    subgroups: group.subgroups?.map((subgroup) => ({
      ...subgroup,
      droppable: droppable(subgroup, PriorityGroupLevel.Secondary),
    })),
  }));
}

export const OtherLevelDrops = {
  Keep: "keep",
  Refuse: "refuse",
} as const;
export type OtherLevelDrops =
  (typeof OtherLevelDrops)[keyof typeof OtherLevelDrops];

function routePriorityCanDropOnGroup<T>(
  drop: PriorityDrop<T>,
  otherLevelHandled: boolean
): PriorityDrop<T>["canDropOnGroup"] {
  return (row, group, subgroup) => {
    const landedOnOtherLevel =
      drop.level === PriorityGroupLevel.Primary
        ? subgroup !== undefined
        : subgroup === undefined;
    if (landedOnOtherLevel && otherLevelHandled) {
      return true;
    }
    return drop.canDropOnGroup(row, group, subgroup);
  };
}

export function routePriorityGroupDrop<T>(
  drop: PriorityDrop<T>,
  otherLevel: PriorityDrop<T>["onGroupDrop"] | undefined
): PriorityDrop<T>["onGroupDrop"] {
  if (!otherLevel) {
    return drop.onGroupDrop;
  }
  return (row, group, subgroup) => {
    const landedOnOtherLevel =
      drop.level === PriorityGroupLevel.Primary
        ? subgroup !== undefined
        : subgroup === undefined;
    if (landedOnOtherLevel) {
      otherLevel(row, group, subgroup);
      return;
    }
    drop.onGroupDrop(row, group, subgroup);
  };
}

function priorityDropBand<T>(
  level: PriorityGroupLevel,
  group: GridTableV2Group<T>,
  subgroup: GridTableV2Group<T> | undefined
): GridTableV2Group<T> | undefined {
  return level === PriorityGroupLevel.Primary ? group : subgroup;
}

export function priorityAllowsUnset(support: ArtifactPrioritySupport): boolean {
  return support.supported && support.allowsUnset;
}

export function rowsMovedByDrag<T>(
  row: T,
  isRowSelected: ((row: T) => boolean) | undefined,
  groups: GridTableV2Group<T>[] | undefined,
  rows: readonly T[]
): readonly T[] {
  if (!isRowSelected?.(row)) {
    return [row];
  }
  return (groups ? groups.flatMap(bandRows) : rows).filter(isRowSelected);
}

function bandRows<T>(group: GridTableV2Group<T>): T[] {
  return group.subgroups ? group.subgroups.flatMap(bandRows) : group.items;
}

export type PriorityDrop<T> = {
  readonly allowsUnset: boolean;
  readonly canDropOnGroup: (
    row: T,
    group: GridTableV2Group<T>,
    subgroup?: GridTableV2Group<T>
  ) => boolean;
  readonly canDragRow: (row: T) => boolean;
  readonly previewCount: (row: T) => number;
  readonly level: PriorityGroupLevel;
  readonly onGroupDrop: (
    row: T,
    group: GridTableV2Group<T>,
    subgroup?: GridTableV2Group<T>
  ) => void;
};

export function priorityGroupLevel(
  grouping: TableGroupingState,
  priorityFieldId: string
): PriorityGroupLevel | undefined {
  if (grouping.primary.fieldId === priorityFieldId) {
    return PriorityGroupLevel.Primary;
  }
  if (grouping.secondary.fieldId === priorityFieldId) {
    return PriorityGroupLevel.Secondary;
  }
  return undefined;
}

export function createPriorityDrop<T extends PriorityRow>({
  allowsUnset,
  canDragRow,
  getArtifactId,
  level,
  mixedSelection,
  onFailure,
  rowsMovedBy,
  write,
}: {
  allowsUnset: boolean;
  canDragRow: (row: T) => boolean;
  getArtifactId: (row: T) => string;
  level: PriorityGroupLevel;
  mixedSelection?: {
    confirm: MixedDropConfirm;
    toBulkRow: (row: T) => ArtifactBulkRow;
  };
  onFailure: (error: unknown) => void;
  rowsMovedBy: (row: T) => readonly T[];
  write: (variables: ArtifactPriorityMutationVariables) => Promise<unknown>;
}): PriorityDrop<T> {
  const canDropOnGroup: PriorityDrop<T>["canDropOnGroup"] = (
    row,
    group,
    subgroup
  ) =>
    level === PriorityGroupLevel.Primary ||
    (subgroup !== undefined && bandRows(group).includes(row));
  return {
    allowsUnset,
    canDragRow,
    canDropOnGroup,
    level,
    previewCount: (row) => rowsMovedBy(row).filter(canDragRow).length,
    onGroupDrop: (row, group, subgroup) => {
      if (!canDropOnGroup(row, group, subgroup)) {
        return;
      }
      const band = priorityDropBand(level, group, subgroup);
      const priority = band ? priorityOfBand(band, allowsUnset) : undefined;
      if (priority === undefined) {
        return;
      }
      const writeRow = (moved: T) =>
        moved.priority === priority
          ? null
          : write({
              artifactId: getArtifactId(moved),
              priority,
              expectedPriority: moved.priority,
            });
      const movedRows = rowsMovedBy(row);
      if (
        mixedSelection &&
        confirmMixedDrop({
          actionLabel: BULK_PRIORITY_ACTION_LABEL,
          changes: (moved) => moved.priority !== priority,
          confirm: mixedSelection.confirm,
          isEligible: canDragRow,
          moved: movedRows,
          onFailure,
          toBulkRow: mixedSelection.toBulkRow,
          valueLabel:
            priority === null ? PRIORITY_LABEL_NONE : PRIORITY_LABELS[priority],
          write: writeRow,
        })
      ) {
        return;
      }
      const writes = movedRows.filter(canDragRow).flatMap((moved) => {
        const pending = writeRow(moved);
        return pending ? [pending] : [];
      });
      if (writes.length === 0) {
        return;
      }
      reportFirstFailure(writes, onFailure);
    },
  };
}

export function priorityDropGridProps<T extends PriorityRow>(
  drop: PriorityDrop<T> | undefined,
  {
    getRowLabel,
    groups,
    otherLevel = OtherLevelDrops.Refuse,
    otherLevelDrop,
  }: {
    getRowLabel: (row: T) => string;
    groups: GridTableV2Group<T>[] | undefined;
    otherLevel?: OtherLevelDrops;
    otherLevelDrop?: PriorityDrop<T>["onGroupDrop"];
  }
): {
  canDropOnGroup: PriorityDrop<T>["canDropOnGroup"] | undefined;
  groups: GridTableV2Group<T>[] | undefined;
  onGroupDrop: PriorityDrop<T>["onGroupDrop"] | undefined;
  rowDrag: ProductGridRowDrag<T> | undefined;
} {
  if (!drop) {
    return {
      canDropOnGroup: undefined,
      groups,
      onGroupDrop: otherLevelDrop,
      rowDrag: undefined,
    };
  }
  return {
    canDropOnGroup: routePriorityCanDropOnGroup(
      drop,
      otherLevelDrop !== undefined
    ),
    groups: withPriorityDropTargets(
      groups,
      drop.level,
      drop.allowsUnset,
      otherLevel
    ),
    onGroupDrop: routePriorityGroupDrop(drop, otherLevelDrop),
    rowDrag: {
      canDragRow: drop.canDragRow,
      getRowLabel,
      previewCount: drop.previewCount,
    },
  };
}
