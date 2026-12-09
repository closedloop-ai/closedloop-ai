import { BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY } from "@repo/api/src/types/branches-list-column-controls-flag";
import { Priority } from "@repo/api/src/types/common";
import {
  createFullyPopulatedSessionsUsageFixture,
  createSessionTableRowFixture,
} from "@repo/app/agents/components/sessions/session-list-fixtures";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { SESSIONS_PRIORITY_COLUMN_ID } from "@repo/app/agents/lib/sessions-table-columns";
import { BranchesListSurfaceV2 } from "@repo/app/branches/components/branches-list-surface-v2";
import { BranchCohortNoticeKind } from "@repo/app/branches/lib/branch-cohort-transparency";
import { BRANCH_PRIORITY_COLUMN_ID } from "@repo/app/branches/lib/branch-column-view-model";
import {
  type BranchRow,
  DEFAULT_BRANCH_FILTERS,
} from "@repo/app/branches/lib/branch-row";
import { BRANCH_SAMPLE_ROWS } from "@repo/app/branches/lib/branch-sample-data";
import { MANUAL_REORDER_HANDLE_NAME_PATTERN } from "@repo/app/shared/lib/manual-reorder-handle-label";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import {
  createStoryDataTransfer,
  fireStoryDrag,
  storyRowDropRect,
} from "@repo/app/shared/storybook/story-drag";
import type { GridRowDropPlacement } from "@repo/design-system/components/ui/grid-table-v2-drag-feedback";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { type ComponentProps, createElement } from "react";
import { fireEvent, fn, userEvent, waitFor } from "storybook/test";
import { type GridStoryRow, ROWS } from "../grid-table-v2-story-model";
import { pointerContractEvent } from "./grid-table-v2-pointer-contract-story";

export const ROW_DRAG_ROWS: readonly GridStoryRow[] = ROWS;

export const ROW_WITHOUT_DROP: GridStoryRow = rowAt(ROW_DRAG_ROWS, 2);

export const RowDragCapability = {
  EveryRow: "every-row",
  WhereDropPossible: "where-drop-possible",
} as const;
export type RowDragCapability =
  (typeof RowDragCapability)[keyof typeof RowDragCapability];

export const ROW_DRAG_CAPABILITIES: Readonly<
  Record<RowDragCapability, { canDragRow: (row: GridStoryRow) => boolean }>
> = {
  [RowDragCapability.EveryRow]: { canDragRow: () => true },
  [RowDragCapability.WhereDropPossible]: {
    canDragRow: (row) => row.id !== ROW_WITHOUT_DROP.id,
  },
};

export type RowDragMove = (
  movedIds: readonly string[],
  targetId: string,
  placement: GridRowDropPlacement
) => void;

export const SESSIONS_GROUPED_BY_PRIORITY: TableGroupingState = {
  ...EMPTY_TABLE_GROUPING,
  primary: {
    ...EMPTY_TABLE_GROUPING.primary,
    fieldId: SESSIONS_PRIORITY_COLUMN_ID,
  },
};

const BRANCHES_GROUPED_BY_PRIORITY: TableGroupingState = {
  ...EMPTY_TABLE_GROUPING,
  primary: {
    ...EMPTY_TABLE_GROUPING.primary,
    fieldId: BRANCH_PRIORITY_COLUMN_ID,
  },
};

export const PRIORITY_DROP_SESSION_ROWS: readonly SessionTableRow[] = [
  createSessionTableRowFixture({
    id: "drop-session-low-1",
    name: "session/drop-low-one",
    priority: Priority.Low,
  }),
  createSessionTableRowFixture({
    id: "drop-session-low-2",
    name: "session/drop-low-two",
    priority: Priority.Low,
  }),
  createSessionTableRowFixture({
    id: "drop-session-urgent",
    name: "session/drop-urgent",
    priority: Priority.Urgent,
  }),
];

export const PRIORITY_DROP_SESSION_USAGE = {
  ...createFullyPopulatedSessionsUsageFixture(),
  totalSessions: PRIORITY_DROP_SESSION_ROWS.length,
};

export const PRIORITY_DROP_BRANCH_ROWS: BranchRow[] = [
  {
    ...rowAt(BRANCH_SAMPLE_ROWS, 0),
    artifactId: "drop-branch-artifact-low",
    id: "drop-branch-low",
    priority: Priority.Low,
  },
  {
    ...rowAt(BRANCH_SAMPLE_ROWS, 1),
    artifactId: "drop-branch-artifact-urgent",
    id: "drop-branch-urgent",
    priority: Priority.Urgent,
  },
];

export const BRANCHES_PRIORITY_DROP_FLAGS = [
  BRANCHES_LIST_COLUMN_CONTROLS_FLAG_KEY,
];

export const priorityWrites = fn<(path: string, body: unknown) => void>();

export const PRIORITY_WRITE_ROUTES: FixtureRoute[] = [
  "/agent-sessions/*",
  "/branches/*",
].map((path) => ({
  method: "PATCH",
  path,
  respond: ({ body, pathname }) => {
    priorityWrites(pathname, body);
    return {};
  },
}));

export function branchesPriorityDropSurfaceProps(
  rows: BranchRow[],
  grouping: TableGroupingState = BRANCHES_GROUPED_BY_PRIORITY
): ComponentProps<typeof BranchesListSurfaceV2> {
  return {
    allRows: rows,
    cohortNotice: { kind: BranchCohortNoticeKind.Hidden, total: rows.length },
    grouping,
    hasActiveFilters: false,
    hasWindow: false,
    includePriorityColumn: true,
    isError: false,
    isPending: false,
    isPlaceholderData: false,
    items: rows,
    onPageChange: fn(),
    onPageSizeChange: fn(),
    onRetry: fn(),
    onShowAllTime: fn(),
    onSort: fn(),
    onSummaryRetry: fn(),
    page: 0,
    pageSize: 25,
    sortBy: "lastActivity",
    sortDir: "desc",
    summaryAnalyticsErrored: false,
    summaryCards: undefined,
    summaryCardsErrored: false,
    summaryCardsPending: false,
    summaryCardsReloading: false,
    toolbar: {
      approved: true,
      dateRange: "30d",
      filters: DEFAULT_BRANCH_FILTERS,
      onDateRangeChange: fn(),
      onFiltersChange: fn(),
      onToggleColumn: fn(),
      rows,
      visibleColumns: BRANCHES_PRIORITY_DROP_COLUMNS,
    },
    total: rows.length,
    totalPages: 1,
    visibleColumns: BRANCHES_PRIORITY_DROP_COLUMNS,
  };
}

export function BranchesDecisionList({
  grouping,
  readOnly = false,
  rows,
}: {
  grouping: TableGroupingState;
  readOnly?: boolean;
  rows: BranchRow[];
}) {
  return createElement(
    "div",
    { className: "flex h-screen flex-col" },
    createElement(BranchesListSurfaceV2, {
      ...branchesPriorityDropSurfaceProps(rows, grouping),
      tagsReadOnly: readOnly,
    })
  );
}

export const HANDLE_MATRIX_SWEEP = { storySweep: { timeoutMs: 9000 } };

export const CELL_DEADLINE = { timeout: 10_000 };

export function storyGridRowById(
  canvasElement: HTMLElement,
  rowId: string
): HTMLElement {
  const row = canvasElement.querySelector<HTMLElement>(
    `[data-grid-row-id="${rowId}"]`
  );
  if (!row) {
    throw new Error(`missing grid row ${rowId}`);
  }
  return row;
}

export function findStoryGridRowById(
  canvasElement: HTMLElement,
  rowId: string
): Promise<HTMLElement> {
  return waitFor(() => storyGridRowById(canvasElement, rowId));
}

export function rowDragHandle(row: HTMLElement): HTMLButtonElement | null {
  const handles = [
    ...row.querySelectorAll<HTMLButtonElement>("[data-grid-row-drag-handle]"),
  ].filter((handle) =>
    MANUAL_REORDER_HANDLE_NAME_PATTERN.test(
      handle.getAttribute("aria-label") ?? ""
    )
  );
  if (handles.length > 1) {
    throw new Error("a row paints one drag handle at most");
  }
  return handles[0] ?? null;
}

export function findRowDragHandle(
  row: HTMLElement
): Promise<HTMLButtonElement> {
  return waitFor(() => requireRowDragHandle(row));
}

export function requireRowDragHandle(row: HTMLElement): HTMLButtonElement {
  const handle = rowDragHandle(row);
  if (!handle) {
    throw new Error(`row ${row.dataset.gridRowId} shows no drag handle`);
  }
  return handle;
}

export function selectedStoryRowIds(canvasElement: HTMLElement): string[] {
  return [
    ...canvasElement.querySelectorAll<HTMLElement>(
      '[data-grid-row-id][aria-selected="true"]'
    ),
  ].map((row) => row.dataset.gridRowId ?? "");
}

export function dragOntoRow(
  source: HTMLElement,
  target: HTMLElement,
  placement: GridRowDropPlacement
): string | null {
  const rect = storyRowDropRect(target);
  target.getBoundingClientRect = () => rect;
  const point = rowDropPoint(rect, placement);
  const dataTransfer = createStoryDataTransfer();
  fireStoryDrag(source, "dragstart", rect.left, 0, dataTransfer);
  fireStoryDrag(target, "dragover", point.x, point.y, dataTransfer);
  const feedback = target.getAttribute("data-row-drop");
  fireStoryDrag(target, "drop", point.x, point.y, dataTransfer);
  fireEvent.dragEnd(source, { dataTransfer });
  return feedback;
}

export function dragOntoGroupHeader(
  source: HTMLElement,
  header: HTMLElement
): boolean {
  return dragOntoGroupHeaderReadingChip(source, header).targeted;
}

export function dragOntoGroupHeaderReadingChip(
  source: HTMLElement,
  header: HTMLElement
): { chipCount: string | null; targeted: boolean } {
  const dataTransfer = createStoryDataTransfer();
  fireStoryDrag(source, "dragstart", 0, 0, dataTransfer);
  fireStoryDrag(header, "dragover", 0, 0, dataTransfer);
  const targeted = header.querySelector('[data-group-drop="target"]') !== null;
  const chipCount =
    header.ownerDocument.querySelector("[data-drag-preview-count]")
      ?.textContent ?? null;
  fireStoryDrag(header, "drop", 0, 0, dataTransfer);
  fireEvent.dragEnd(source, { dataTransfer });
  return { chipCount, targeted };
}

export function storyGroupHeader(
  canvasElement: HTMLElement,
  label: string
): HTMLElement {
  const header = [
    ...canvasElement.querySelectorAll<HTMLElement>("[data-grid-group-header]"),
  ].find((candidate) =>
    candidate
      .querySelector("[data-grid-group-toggle]")
      ?.textContent?.includes(label)
  );
  if (!header) {
    throw new Error(`missing group header ${label}`);
  }
  return header;
}

export async function rangeDragAcrossRows(
  rows: readonly HTMLElement[]
): Promise<void> {
  const first = rows[0];
  const last = rows.at(-1);
  const gridBody = first?.closest<HTMLElement>("[data-grid-body]");
  if (!(first && last && gridBody)) {
    throw new Error("a range drag needs two rows inside a grid body");
  }
  if (first.getBoundingClientRect().height === 0) {
    rows.forEach((row, index) => {
      const top = index * SYNTHETIC_ROW_HEIGHT_PX;
      row.getBoundingClientRect = () =>
        new DOMRect(0, top, 600, SYNTHETIC_ROW_HEIGHT_PX);
    });
  }
  const centreOf = (row: HTMLElement) => {
    const rect = row.getBoundingClientRect();
    return Math.round(rect.top + rect.height / 2);
  };
  const pressCell =
    first.querySelector<HTMLElement>('[role="gridcell"][data-column-id]') ??
    first;
  await userEvent.pointer([
    {
      coords: { clientY: centreOf(first) },
      keys: "[MouseLeft>]",
      target: pressCell,
    },
    { coords: { clientY: centreOf(last) }, target: gridBody },
    { keys: "[/MouseLeft]", target: gridBody },
  ]);
}

export async function pressRowDragHandle(
  handle: HTMLElement,
  settled: () => boolean
): Promise<void> {
  fireEvent.pointerDown(handle, pointerContractEvent(1, 0, 0));
  await waitFor(() => {
    if (!settled()) {
      throw new Error("the press did not settle");
    }
  });
}

const SYNTHETIC_ROW_HEIGHT_PX = 44;
const BRANCHES_PRIORITY_DROP_COLUMNS = new Set([
  "owner",
  "status",
  BRANCH_PRIORITY_COLUMN_ID,
]);

function rowDropPoint(
  rect: DOMRect,
  placement: GridRowDropPlacement
): { x: number; y: number } {
  if (placement === "inside") {
    return { x: rect.left + 32, y: rect.top + rect.height / 2 };
  }
  return placement === "before"
    ? { x: rect.left, y: rect.top + 2 }
    : { x: rect.left, y: rect.bottom - 2 };
}

function rowAt<T>(rows: readonly T[], index: number): T {
  const row = rows[index];
  if (row === undefined) {
    throw new Error(`fixture row ${index} is missing`);
  }
  return row;
}
