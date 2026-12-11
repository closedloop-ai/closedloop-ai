import {
  runViewStateMigration,
  type ViewStateMigrationSpec,
} from "../../shared/lib/view-state-migration";

export const SESSIONS_SAVED_VIEW_VERSION = 1;

export const SESSIONS_SAVED_VIEW_UNVERSIONED = 0;

const SESSIONS_SAVED_VIEW_VERSION_COST_RELOCATION = 1;

const SESSIONS_MIGRATED_COST_COLUMN_ID = "cost";

export function relocateColumnToCanonicalSlot(
  persistedOrder: readonly string[],
  canonicalOrder: readonly string[],
  columnId: string,
  geometry?: ColumnBudgetGeometry
): string[] {
  const canonicalIndex = canonicalOrder.indexOf(columnId);
  if (canonicalIndex === -1 || !persistedOrder.includes(columnId)) {
    return [...persistedOrder];
  }
  const predecessors = new Set(canonicalOrder.slice(0, canonicalIndex));
  const withoutColumn = persistedOrder.filter((id) => id !== columnId);

  const anchorIndex = findLastIndex(withoutColumn, (id) =>
    predecessors.has(id)
  );
  const insertAt = geometry
    ? Math.min(
        anchorIndex + 1,
        lastSlotWithinBudget(withoutColumn, columnId, geometry)
      )
    : anchorIndex + 1;
  const next = [...withoutColumn];
  next.splice(insertAt, 0, columnId);
  return next;
}

export function migrateSavedColumnOrder(
  columnOrder: readonly string[],
  canonicalOrder: readonly string[],
  fromVersion: number,
  geometry?: ColumnBudgetGeometry
): { columnOrder: string[]; version: number } {
  const migrated = runViewStateMigration<readonly string[]>(
    {
      currentVersion: SESSIONS_SAVED_VIEW_VERSION,
      steps: [
        {
          apply: (order) =>
            relocateColumnToCanonicalSlot(
              order,
              canonicalOrder,
              SESSIONS_MIGRATED_COST_COLUMN_ID,
              geometry
            ),
          version: SESSIONS_SAVED_VIEW_VERSION_COST_RELOCATION,
        },
      ],
    },
    columnOrder,
    fromVersion
  );
  return { columnOrder: [...migrated.value], version: migrated.version };
}

export const SESSIONS_SAVED_VIEW_HIDDEN_VERSION = 4;

const SESSIONS_HIDDEN_MIGRATION_V1_COLUMN_IDS = ["pr", "merge", "updated"];

export const SESSIONS_HIDDEN_MIGRATION_V1_VERSION = 1;

const SESSIONS_HIDDEN_MIGRATION_V2_COLUMN_IDS = [
  "started",
  "projects",
  "issues",
];

const SESSIONS_HIDDEN_MIGRATION_V2_VERSION = 2;

const SESSIONS_HIDDEN_MIGRATION_V3_COLUMN_IDS = ["tags"];

const SESSIONS_HIDDEN_MIGRATION_V3_VERSION = 3;

export const SESSIONS_HIDDEN_MIGRATION_STEPS: readonly {
  version: number;
  columnIds: readonly string[];
}[] = [
  {
    version: SESSIONS_HIDDEN_MIGRATION_V1_VERSION,
    columnIds: SESSIONS_HIDDEN_MIGRATION_V1_COLUMN_IDS,
  },
  {
    version: SESSIONS_HIDDEN_MIGRATION_V2_VERSION,
    columnIds: SESSIONS_HIDDEN_MIGRATION_V2_COLUMN_IDS,
  },
  {
    version: SESSIONS_HIDDEN_MIGRATION_V3_VERSION,
    columnIds: SESSIONS_HIDDEN_MIGRATION_V3_COLUMN_IDS,
  },
  {
    version: 4,
    columnIds: ["comments"],
  },
];

export const SESSIONS_HIDDEN_MIGRATION_COLUMN_IDS: readonly string[] =
  SESSIONS_HIDDEN_MIGRATION_STEPS.flatMap((step) => step.columnIds);

export function migrateSavedHiddenColumns(
  hiddenColumns: readonly string[],
  fromVersion: number
): { hiddenColumns: string[]; version: number } {
  const migrated = runViewStateMigration<readonly string[]>(
    SESSIONS_HIDDEN_MIGRATION_SPEC,
    hiddenColumns,
    fromVersion
  );
  return { hiddenColumns: [...migrated.value], version: migrated.version };
}

function appendMissingHiddenColumns(
  hiddenColumns: readonly string[],
  columnIds: readonly string[]
): string[] {
  const present = new Set(hiddenColumns);
  const added = columnIds.filter((id) => !present.has(id));
  return [...hiddenColumns, ...added];
}

const SESSIONS_HIDDEN_MIGRATION_SPEC: ViewStateMigrationSpec<
  readonly string[]
> = {
  currentVersion: SESSIONS_SAVED_VIEW_HIDDEN_VERSION,
  steps: SESSIONS_HIDDEN_MIGRATION_STEPS.map((step) => ({
    apply: (hiddenColumns: readonly string[]) =>
      appendMissingHiddenColumns(hiddenColumns, step.columnIds),
    version: step.version,
  })),
};

function findLastIndex<T>(
  items: readonly T[],
  predicate: (item: T) => boolean
): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (predicate(items[index])) {
      return index;
    }
  }
  return -1;
}

export type ColumnBudgetGeometry = {
  widthsPx: Readonly<Record<string, number>>;

  leadWidthPx: number;

  budgetPx: number;

  hiddenColumnIds?: ReadonlySet<string>;
};

function lastSlotWithinBudget(
  order: readonly string[],
  columnId: string,
  geometry: ColumnBudgetGeometry
): number {
  const { widthsPx, leadWidthPx, budgetPx, hiddenColumnIds } = geometry;
  const movedWidthPx = widthsPx[columnId] ?? 0;
  let endPx = leadWidthPx + movedWidthPx;
  let lastFitting = 0;
  for (const [index, id] of order.entries()) {
    if (endPx > budgetPx) {
      return lastFitting;
    }
    lastFitting = index;
    if (!hiddenColumnIds?.has(id)) {
      endPx += widthsPx[id] ?? 0;
    }
  }
  return endPx > budgetPx ? lastFitting : order.length;
}
