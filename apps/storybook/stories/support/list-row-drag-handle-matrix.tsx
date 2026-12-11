import { SessionsListSurfaceV2 } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import {
  AgentSessionsDataSourceProvider,
  useAgentSessionsDataSourceOptional,
} from "@repo/app/agents/data-source/provider";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { ISSUE_PRIORITY_COLUMN_ID } from "@repo/app/artifacts/components/artifact-list-model";
import { projectStoryProject } from "@repo/app/projects/components/project-artifact-story-fixtures";
import { projectArtifactPlacementCapabilityKey } from "@repo/app/projects/hooks/use-artifact-placement";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { DateRange } from "@repo/app/shared/lib/format-utils";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import type { StoryObj } from "@storybook/react";
import { useQueryClient } from "@tanstack/react-query";
import {
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { expect, fireEvent, waitFor } from "storybook/test";
import {
  type ArtifactListCase,
  RowWithoutDrop,
  rowWithoutDropCase,
} from "./list-row-drag-artifact-fixtures";
import {
  bandHeaderOfRow,
  PROJECT_DETAIL_STATUS_LOCKED_TREE,
  ProjectDetailList,
  projectDetailRoutes,
} from "./list-row-drag-decision-fixtures";
import {
  CELL_DEADLINE,
  findRowDragHandle,
  PRIORITY_DROP_SESSION_USAGE,
  rowDragHandle,
  storyGridRowById,
} from "./list-row-drag-story-fixtures";

export const HandleState = {
  Absent: "absent",
  Live: "live",
} as const;
export type HandleState = (typeof HandleState)[keyof typeof HandleState];

export type HandleMatrixRow = {
  expected: HandleState;
  id: string;
  label: string;
};

export type HandleMatrixCell = {
  grouped: boolean;
  name: string;
  rows: readonly HandleMatrixRow[];
  sorted?: boolean;
};

type MatrixPlayContext = Pick<
  Parameters<NonNullable<StoryObj["play"]>>[0],
  "canvasElement" | "step"
>;

export function HandleMatrixStage<Cell extends HandleMatrixCell>({
  cells,
  render,
}: {
  cells: readonly Cell[];
  render: (cell: Cell) => ReactNode;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = stage.current;
    const show = (event: Event) =>
      setShown(
        event instanceof CustomEvent && typeof event.detail === "string"
          ? event.detail
          : null
      );
    node?.addEventListener(SHOW_CELL_EVENT, show);
    return () => node?.removeEventListener(SHOW_CELL_EVENT, show);
  }, []);
  const cell = cells.find((candidate) => candidate.name === shown);
  return (
    <div data-handle-matrix-stage="" ref={stage}>
      {cell ? (
        <div data-handle-matrix-cell={cell.name} key={cell.name}>
          {render(cell)}
        </div>
      ) : null}
    </div>
  );
}

export async function playHandleMatrix<Cell extends HandleMatrixCell>(
  { canvasElement, step }: MatrixPlayContext,
  cells: readonly Cell[],
  page: {
    prepare?: (cell: Cell) => void;
    settled?: (cell: Cell) => Promise<void>;
  } = {}
): Promise<void> {
  const failures: string[] = [];
  const stage = await matrixStage(canvasElement);
  try {
    for (const cell of cells) {
      try {
        await step(cell.name, async () => {
          page.prepare?.(cell);
          await showHandleMatrixCell(canvasElement, cell);
          await page.settled?.(cell);
          await expectHandleStates(canvasElement, cell);
        });
      } catch (error) {
        failures.push(
          `[${cell.name}] ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  } finally {
    fireEvent(stage, new CustomEvent(SHOW_CELL_EVENT, { detail: null }));
  }
  if (failures.length > 0) {
    throw new Error(
      `${failures.length} of ${cells.length} cells failed:\n${failures.join("\n")}`
    );
  }
}

async function expectHandleStates(
  canvasElement: HTMLElement,
  cell: HandleMatrixCell
): Promise<void> {
  for (const row of cell.rows) {
    await waitFor(() => storyGridRowById(canvasElement, row.id), CELL_DEADLINE);
  }
  await waitFor(
    () =>
      expect(
        canvasElement.querySelectorAll("[data-grid-group-header]").length > 0,
        `${cell.name}: bands painted`
      ).toBe(cell.grouped),
    CELL_DEADLINE
  );
  if (cell.sorted !== undefined) {
    await waitFor(
      () =>
        expect(
          canvasElement.querySelector(SORTED_COLUMN_HEADER) !== null,
          `${cell.name}: a column shows the sort`
        ).toBe(cell.sorted),
      CELL_DEADLINE
    );
  }
  for (const row of cell.rows) {
    await expectHandleState(canvasElement, cell.name, row);
  }
}

const SORTED_COLUMN_HEADER =
  '[aria-sort="ascending"], [aria-sort="descending"]';

async function expectHandleState(
  canvasElement: HTMLElement,
  cellName: string,
  { expected, id, label }: HandleMatrixRow
): Promise<void> {
  const where = `${cellName}, row ${label}`;
  const painted = storyGridRowById(canvasElement, id);
  if (expected === HandleState.Absent) {
    await expect(rowDragHandle(painted), `${where}: no handle`).toBeNull();
    return;
  }
  const handle = await findRowDragHandle(painted);
  await expect(handle, where).toHaveAccessibleName(
    manualReorderHandleLabel(label)
  );
  await expect(handle, `${where}: a live handle`).toBeEnabled();
  await expect(handle, `${where}: a live handle`).toHaveAttribute(
    "draggable",
    "true"
  );
}

export type ArtifactMatrixCell = HandleMatrixCell & { list: ArtifactListCase };

export function artifactMatrixCell(
  grouping: string,
  list: ArtifactListCase,
  expected: HandleState | readonly HandleState[]
): ArtifactMatrixCell {
  const search = new URLSearchParams(list.search);
  const sorted = search.has("sort");
  return {
    grouped: search.has("group"),
    list,
    name: `${grouping}, ${sorted ? "sorted" : "no sort"}`,
    rows: list.documents.map((document, index) => ({
      expected:
        typeof expected === "string" ? expected : rowState(expected, index),
      id: document.id,
      label: document.slug,
    })),
    sorted,
  };
}

export function rowsWithoutDropCells(
  kind: ArtifactListCase["kind"]
): ArtifactMatrixCell[] {
  const { Absent, Live } = HandleState;
  const { NoProject, StatusLocked } = RowWithoutDrop;
  const cell = (
    name: string,
    lacking: RowWithoutDrop,
    view: Parameters<typeof rowWithoutDropCase>[2],
    expected: readonly HandleState[]
  ) =>
    artifactMatrixCell(name, rowWithoutDropCase(kind, lacking, view), expected);
  const noProject = "a row in no project";
  const locked = "a row whose status cannot be edited";
  const unwritten =
    kind === ArtifactKind.Issue
      ? { group: "tags" }
      : { group: ISSUE_PRIORITY_COLUMN_ID, writes: false };
  return [
    cell(`${noProject}, ungrouped`, NoProject, {}, [Live, Absent]),
    cell(`${noProject}, ungrouped`, NoProject, { sorted: true }, [
      Live,
      Absent,
    ]),
    cell(
      `${noProject}, grouped by a field the page writes (priority)`,
      NoProject,
      { group: ISSUE_PRIORITY_COLUMN_ID },
      [Live, Live]
    ),
    cell(
      `${noProject}, grouped by a field the page cannot write (${unwritten.group})`,
      NoProject,
      unwritten,
      [Live, Absent]
    ),
    cell(`${locked}, grouped by status`, StatusLocked, { group: "status" }, [
      Live,
      Absent,
    ]),
    cell(`${locked}, ungrouped`, StatusLocked, {}, [Live, Live]),
  ];
}

function rowState(states: readonly HandleState[], index: number): HandleState {
  const state = states[index];
  if (!state) {
    throw new Error(`the cell names no handle state for row ${index}`);
  }
  return state;
}

export function SessionsDecisionList({
  grouping,
  rows,
  source,
}: {
  grouping: TableGroupingState;
  rows: readonly SessionTableRow[];
  source?: (own: AgentSessionsDataSource) => AgentSessionsDataSource;
}) {
  const own = useAgentSessionsDataSourceOptional();
  const replaced = useMemo(
    () => (own && source ? source(own) : null),
    [own, source]
  );
  const list = (
    <SessionsListSurfaceV2
      className="h-screen"
      initialDateRange={DateRange.AllTime}
      initialGrouping={grouping}
      rows={[...rows]}
      usage={PRIORITY_DROP_SESSION_USAGE}
    />
  );
  return replaced ? (
    <AgentSessionsDataSourceProvider dataSource={replaced}>
      {list}
    </AgentSessionsDataSourceProvider>
  ) : (
    list
  );
}

export const ProjectDetailPermission = {
  Denied: "denied",
  Granted: "granted",
  LandsDenied: "lands denied",
  LandsGranted: "lands granted",
} as const;
export type ProjectDetailPermission =
  (typeof ProjectDetailPermission)[keyof typeof ProjectDetailPermission];

function projectDetailPermissionIsHeld(
  permission: ProjectDetailPermission
): boolean {
  return (
    permission === ProjectDetailPermission.LandsDenied ||
    permission === ProjectDetailPermission.LandsGranted
  );
}

function setProjectDetailPermission(permission: ProjectDetailPermission): void {
  projectDetailPermission.granted =
    permission === ProjectDetailPermission.Granted ||
    permission === ProjectDetailPermission.LandsGranted;
  projectDetailPermission.landed = projectDetailPermissionIsHeld(permission)
    ? new Promise<void>((release) => {
        projectDetailPermission.release = release;
      })
    : Promise.resolve();
}

export const PROJECT_DETAIL_MATRIX_ROUTES = projectDetailRoutes(async () => {
  const { granted, landed } = projectDetailPermission;
  await landed;
  return granted;
});

export function ProjectDetailMatrixList({
  category,
  grouped,
  sorted,
  statusLocked = false,
}: {
  category?: "documents";
  grouped: boolean;
  sorted: boolean;
  statusLocked?: boolean;
}) {
  const queryClient = useQueryClient();
  const permissionKey = projectArtifactPlacementCapabilityKey(
    projectStoryProject.id
  );
  useState(() => {
    queryClient.removeQueries({ queryKey: permissionKey });
    return null;
  });
  const read = useSyncExternalStore(
    (notify) =>
      queryClient.getQueryCache().subscribe(() => queueMicrotask(notify)),
    () => queryClient.getQueryState(permissionKey)?.status ?? "unread"
  );
  return (
    <div data-project-detail-permission-read={read}>
      <ProjectDetailList
        category={category}
        grouped={grouped}
        sorted={sorted}
        tree={statusLocked ? PROJECT_DETAIL_STATUS_LOCKED_TREE : undefined}
      />
    </div>
  );
}

export function playProjectDetailMatrix<
  Cell extends HandleMatrixCell & { permission: ProjectDetailPermission },
>(context: MatrixPlayContext, cells: readonly Cell[]): Promise<void> {
  const { canvasElement } = context;
  return playHandleMatrix(context, cells, {
    prepare: (cell) => setProjectDetailPermission(cell.permission),
    settled: async (cell) => {
      if (projectDetailPermissionIsHeld(cell.permission)) {
        await projectDetailPermissionRead(canvasElement, "pending");
        await expectHandleStates(canvasElement, {
          ...cell,
          name: `${cell.name}, before the read lands`,
          rows: cell.rows.map((row) => ({
            ...row,
            expected: HandleState.Absent,
          })),
        });
        projectDetailPermission.release?.();
      }
      await projectDetailPermissionRead(canvasElement, "success");
    },
  });
}

function projectDetailPermissionRead(
  canvasElement: HTMLElement,
  status: "pending" | "success"
): Promise<void> {
  return waitFor(
    () =>
      expect(
        canvasElement.querySelector("[data-project-detail-permission-read]")
      ).toHaveAttribute("data-project-detail-permission-read", status),
    CELL_DEADLINE
  );
}

const projectDetailPermission: {
  granted: boolean;
  landed: Promise<void>;
  release?: () => void;
} = { granted: false, landed: Promise.resolve() };

const SHOW_CELL_EVENT = "handle-matrix-show-cell";

function matrixStage(canvasElement: HTMLElement): Promise<Element> {
  return waitFor(() => {
    const node = canvasElement.querySelector("[data-handle-matrix-stage]");
    if (!node) {
      throw new Error("the matrix stage is not mounted");
    }
    return node;
  });
}

export async function showHandleMatrixCell(
  canvasElement: HTMLElement,
  cell: Pick<HandleMatrixCell, "name">
): Promise<void> {
  fireEvent(
    await matrixStage(canvasElement),
    new CustomEvent(SHOW_CELL_EVENT, { detail: cell.name })
  );
  await waitFor(
    () =>
      expect(
        canvasElement.querySelector("[data-handle-matrix-cell]")
      ).toHaveAttribute("data-handle-matrix-cell", cell.name),
    CELL_DEADLINE
  );
}

export function expectRowBands(
  canvasElement: HTMLElement,
  bands: readonly (readonly string[])[]
): Promise<void> {
  return waitFor(() => {
    const headers = bands.map((rowIds) => {
      const [first, ...rest] = rowIds.map((id) =>
        bandHeaderOfRow(canvasElement, id)
      );
      for (const header of rest) {
        expect(header).toBe(first);
      }
      return first;
    });
    expect(new Set(headers).size).toBe(bands.length);
  }, CELL_DEADLINE);
}

export function expectUngroupedRows(
  canvasElement: HTMLElement,
  rowIds: readonly string[]
): Promise<void> {
  return waitFor(() => {
    for (const id of rowIds) {
      storyGridRowById(canvasElement, id);
    }
    expect(
      canvasElement.querySelectorAll("[data-grid-group-header]")
    ).toHaveLength(0);
  }, CELL_DEADLINE);
}
