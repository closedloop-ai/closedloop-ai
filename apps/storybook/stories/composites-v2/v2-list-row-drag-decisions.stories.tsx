import { Priority } from "@repo/api/src/types/common";
import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { GRID_TABLE_V2_FAVORITE_TRACK } from "@repo/design-system/lib/grid-table-v2-constants";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import {
  ArtifactListCaseView,
  DECISION_PLACEMENT_QUERY_DATA,
  DOCUMENT_WRITE_ROUTES,
  documentWrites,
  placementReads,
  placementWrites,
  SORTED_DOCUMENTS_BY_PRIORITY,
  SORTED_DOCUMENTS_BY_UNWRITABLE_PRIORITY,
  SORTED_ISSUES_BY_PRIORITY,
  SORTED_ISSUES_BY_PROJECT,
} from "../support/list-row-drag-artifact-fixtures";
import {
  applyProjectListView,
  BRANCHES_BY_PRIORITY,
  BRANCHES_BY_REPOSITORY,
  BRANCHES_BY_REPOSITORY_THEN_PRIORITY,
  bandHeaderOfRow,
  HANDLE_RULE_SESSION_ROWS,
  KNOWN_PRIORITY_BRANCH,
  nonPriorityWriteKeys,
  OTHER_BAND_URGENT_BRANCH,
  OTHER_BAND_URGENT_SESSION,
  OWN_BAND_LOW_BRANCH,
  OWN_BAND_LOW_SESSION,
  OWN_BAND_URGENT_BRANCH,
  OWN_BAND_URGENT_SESSION,
  PROJECT_DETAIL_ROW_IDS,
  ProjectDetailList,
  ProjectListCase,
  projectDetailPermissionReads,
  projectDetailRoutes,
  READ_ONLY_SESSION,
  readOnlySessionSource,
  SESSIONS_BY_PRIORITY,
  SESSIONS_BY_STATUS,
  SESSIONS_BY_STATUS_THEN_PRIORITY,
  SORTED_PROJECT_HIGH,
  UNGROUPED,
  UNKNOWN_PRIORITY_BRANCH,
  UNKNOWN_PRIORITY_SESSION,
  WRITABLE_SESSION,
} from "../support/list-row-drag-decision-fixtures";
import {
  type ArtifactMatrixCell,
  artifactMatrixCell,
  expectRowBands,
  HandleMatrixStage,
  HandleState,
  SessionsDecisionList,
  showHandleMatrixCell,
} from "../support/list-row-drag-handle-matrix";
import {
  BRANCHES_PRIORITY_DROP_FLAGS,
  BranchesDecisionList,
  dragOntoGroupHeader,
  findRowDragHandle,
  findStoryGridRowById,
  PRIORITY_DROP_BRANCH_ROWS,
  PRIORITY_DROP_SESSION_ROWS,
  PRIORITY_WRITE_ROUTES,
  priorityWrites,
  rowDragHandle,
  storyGridRowById,
} from "../support/list-row-drag-story-fixtures";
import { rightClickRow } from "../support/row-context-menu-pointer";

const meta = {
  title: "Composites/Shared/Artifact List/List Row Drag Decisions",
  component: ProductGridTableV2,
  tags: ["stable", "autodocs"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => {
    documentWrites.mockClear();
    placementReads.mockClear();
    placementWrites.mockClear();
    priorityWrites.mockClear();
    projectDetailPermissionReads.mockClear();
  },
} satisfies Meta;

// No controls: each story pins one ruled drag decision on a page's own list and fixture rows.

export default meta;

type Story = StoryObj;

export const PriorityHandleOnlyOnWritableSessions: Story = {
  parameters: { appCore: { apiRoutes: PRIORITY_WRITE_ROUTES } },
  render: () => (
    <SessionsDecisionList
      grouping={SESSIONS_BY_PRIORITY}
      rows={HANDLE_RULE_SESSION_ROWS}
      source={readOnlySessionSource}
    />
  ),
  play: async ({ canvasElement }) => {
    const writable = await findStoryGridRowById(
      canvasElement,
      WRITABLE_SESSION.id
    );
    await expect(await findRowDragHandle(writable)).toHaveAccessibleName(
      manualReorderHandleLabel(WRITABLE_SESSION.name)
    );
    await expect(
      rowDragHandle(
        storyGridRowById(canvasElement, UNKNOWN_PRIORITY_SESSION.id)
      )
    ).toBeNull();
    await expect(
      rowDragHandle(storyGridRowById(canvasElement, READ_ONLY_SESSION.id))
    ).toBeNull();
  },
};

export const PriorityHandleOnlyOnKnownPriorityBranches: Story = {
  parameters: {
    appCore: {
      apiRoutes: PRIORITY_WRITE_ROUTES,
      enabledFlags: BRANCHES_PRIORITY_DROP_FLAGS,
    },
  },
  render: () => (
    <BranchesDecisionList
      grouping={BRANCHES_BY_PRIORITY}
      rows={[KNOWN_PRIORITY_BRANCH, UNKNOWN_PRIORITY_BRANCH]}
    />
  ),
  play: async ({ canvasElement }) => {
    const known = await findStoryGridRowById(
      canvasElement,
      KNOWN_PRIORITY_BRANCH.id
    );
    await expect(await findRowDragHandle(known)).toHaveAccessibleName(
      manualReorderHandleLabel(KNOWN_PRIORITY_BRANCH.branchName)
    );
    await expect(
      rowDragHandle(storyGridRowById(canvasElement, UNKNOWN_PRIORITY_BRANCH.id))
    ).toBeNull();
  },
};

export const BandDropOnlyOnWritableGroupingDocuments: Story = {
  parameters: {
    appCore: {
      apiRoutes: DOCUMENT_WRITE_ROUTES,
      queryData: DECISION_PLACEMENT_QUERY_DATA,
    },
  },
  render: () => <WritableGroupingStage cells={DOCUMENTS_GROUPING_CELLS} />,
  play: (context) =>
    playWritableGroupingDrop(context, DOCUMENTS_GROUPING_CELLS),
};

export const BandDropOnlyOnWritableGroupingIssues: Story = {
  parameters: {
    appCore: {
      apiRoutes: DOCUMENT_WRITE_ROUTES,
      queryData: DECISION_PLACEMENT_QUERY_DATA,
    },
  },
  render: () => <WritableGroupingStage cells={ISSUES_GROUPING_CELLS} />,
  play: (context) => playWritableGroupingDrop(context, ISSUES_GROUPING_CELLS),
};

export const ProjectDetailsWithoutPermissionShowsNoHandle: Story = {
  parameters: { appCore: { apiRoutes: projectDetailRoutes(false) } },
  render: () => <ProjectDetailList sorted={false} />,
  play: ({ canvasElement }) => playNoProjectDetailHandle(canvasElement),
};

export const ProjectDetailsWithoutPermissionSortedShowsNoHandle: Story = {
  parameters: { appCore: { apiRoutes: projectDetailRoutes(false) } },
  render: () => <ProjectDetailList sorted />,
  play: ({ canvasElement }) => playNoProjectDetailHandle(canvasElement),
};

export const GroupedProjectListKeepsRowActions: Story = {
  render: () => (
    <ProjectListCase
      groupBy="priority"
      persists
      rowActions
      sorted={false}
      viewKey="list-row-drag-decisions-row-actions"
    />
  ),
  play: async ({ canvasElement }) => {
    await applyProjectListView(canvasElement);
    const row = await findStoryGridRowById(
      canvasElement,
      SORTED_PROJECT_HIGH.id
    );
    await expect(await findRowDragHandle(row)).toBeEnabled();
    await expect(within(row).queryByRole("checkbox")).toBeNull();
    await expect(
      row.style.gridTemplateColumns.startsWith(
        `${GRID_TABLE_V2_FAVORITE_TRACK} `
      )
    ).toBe(true);
    // ISS-14491: the row's actions open on a right-click, with no column.
    await rightClickRow(row);
    await expect(
      await screen.findByRole("menuitem", { name: "Delete project" })
    ).toBeVisible();
    await userEvent.keyboard("{Escape}");
    const grid = within(canvasElement).getByRole("grid");
    await expect(grid.scrollWidth).toBeLessThanOrEqual(grid.clientWidth);
  },
};

export const SecondaryPriorityDropStaysInOwnBandSessions: Story = {
  parameters: { appCore: { apiRoutes: PRIORITY_WRITE_ROUTES } },
  render: () => (
    <SessionsDecisionList
      grouping={SESSIONS_BY_STATUS_THEN_PRIORITY}
      rows={[
        OWN_BAND_LOW_SESSION,
        OWN_BAND_URGENT_SESSION,
        OTHER_BAND_URGENT_SESSION,
      ]}
    />
  ),
  play: ({ canvasElement }) =>
    playOwnBandSubgroupDrop(canvasElement, {
      movedId: OWN_BAND_LOW_SESSION.id,
      otherBandRowId: OTHER_BAND_URGENT_SESSION.id,
      ownBandRowId: OWN_BAND_URGENT_SESSION.id,
      writePath: `/agent-sessions/${OWN_BAND_LOW_SESSION.id}`,
    }),
};

export const SecondaryPriorityDropStaysInOwnBandBranches: Story = {
  parameters: {
    appCore: {
      apiRoutes: PRIORITY_WRITE_ROUTES,
      enabledFlags: BRANCHES_PRIORITY_DROP_FLAGS,
    },
  },
  render: () => (
    <BranchesDecisionList
      grouping={BRANCHES_BY_REPOSITORY_THEN_PRIORITY}
      rows={[
        OWN_BAND_LOW_BRANCH,
        OWN_BAND_URGENT_BRANCH,
        OTHER_BAND_URGENT_BRANCH,
      ]}
    />
  ),
  play: ({ canvasElement }) =>
    playOwnBandSubgroupDrop(canvasElement, {
      movedId: OWN_BAND_LOW_BRANCH.id,
      otherBandRowId: OTHER_BAND_URGENT_BRANCH.id,
      ownBandRowId: OWN_BAND_URGENT_BRANCH.id,
      writePath: `/branches/${OWN_BAND_LOW_BRANCH.artifactId}`,
    }),
};

export const SessionsUngroupedShowsNoHandle: Story = {
  parameters: { appCore: { apiRoutes: PRIORITY_WRITE_ROUTES } },
  render: () => (
    <SessionsDecisionList
      grouping={UNGROUPED}
      rows={PRIORITY_DROP_SESSION_ROWS}
    />
  ),
  play: ({ canvasElement }) =>
    playNoHandle(canvasElement, PRIORITY_DROP_SESSION_ROWS, false),
};

export const SessionsGroupedByStatusShowsNoHandle: Story = {
  parameters: { appCore: { apiRoutes: PRIORITY_WRITE_ROUTES } },
  render: () => (
    <SessionsDecisionList
      grouping={SESSIONS_BY_STATUS}
      rows={PRIORITY_DROP_SESSION_ROWS}
    />
  ),
  play: ({ canvasElement }) =>
    playNoHandle(canvasElement, PRIORITY_DROP_SESSION_ROWS, true),
};

export const BranchesUngroupedShowsNoHandle: Story = {
  parameters: {
    appCore: {
      apiRoutes: PRIORITY_WRITE_ROUTES,
      enabledFlags: BRANCHES_PRIORITY_DROP_FLAGS,
    },
  },
  render: () => (
    <BranchesDecisionList
      grouping={UNGROUPED}
      rows={PRIORITY_DROP_BRANCH_ROWS}
    />
  ),
  play: ({ canvasElement }) =>
    playNoHandle(canvasElement, PRIORITY_DROP_BRANCH_ROWS, false),
};

export const BranchesGroupedByRepositoryShowsNoHandle: Story = {
  parameters: {
    appCore: {
      apiRoutes: PRIORITY_WRITE_ROUTES,
      enabledFlags: BRANCHES_PRIORITY_DROP_FLAGS,
    },
  },
  render: () => (
    <BranchesDecisionList
      grouping={BRANCHES_BY_REPOSITORY}
      rows={PRIORITY_DROP_BRANCH_ROWS}
    />
  ),
  play: ({ canvasElement }) =>
    playNoHandle(canvasElement, PRIORITY_DROP_BRANCH_ROWS, true),
};

type WritableGroupingCells = {
  unwritable: ArtifactMatrixCell;
  writable: ArtifactMatrixCell;
};

function WritableGroupingStage({ cells }: { cells: WritableGroupingCells }) {
  return (
    <HandleMatrixStage
      cells={[cells.unwritable, cells.writable]}
      render={(cell) => <ArtifactListCaseView list={cell.list} />}
    />
  );
}

async function playWritableGroupingDrop(
  { canvasElement, step }: StoryContext,
  { unwritable, writable }: WritableGroupingCells
): Promise<void> {
  const [acceptedSource, acceptedBandMate] = writable.list.documents;
  const acceptedTarget = writable.list.documents.at(-1);
  if (!(acceptedSource && acceptedBandMate && acceptedTarget)) {
    throw new Error("the writable list needs three rows");
  }
  const [refusedSource] = unwritable.list.documents;
  const refusedTarget = unwritable.list.documents.at(-1);
  if (!(refusedSource && refusedTarget)) {
    throw new Error("the unwritable list needs two rows");
  }
  await step(unwritable.name, async () => {
    await showHandleMatrixCell(canvasElement, unwritable);
    await expectRowBands(
      canvasElement,
      unwritable.list.documents.map((document) => [document.id])
    );
    const refusedHandle = await findRowDragHandle(
      await findStoryGridRowById(canvasElement, refusedSource.id)
    );
    await expect(refusedHandle).toBeEnabled();
    await expect(
      dragOntoGroupHeader(
        refusedHandle,
        bandHeaderOfRow(canvasElement, refusedTarget.id)
      )
    ).toBe(false);
  });
  await step(writable.name, async () => {
    await showHandleMatrixCell(canvasElement, writable);
    await expectRowBands(canvasElement, [
      [acceptedSource.id, acceptedBandMate.id],
      [acceptedTarget.id],
    ]);
    const acceptedHandle = await findRowDragHandle(
      await findStoryGridRowById(canvasElement, acceptedSource.id)
    );
    await expect(acceptedHandle).toBeEnabled();
    await expect(
      dragOntoGroupHeader(
        acceptedHandle,
        bandHeaderOfRow(canvasElement, acceptedTarget.id)
      )
    ).toBe(true);
    await waitFor(() =>
      expect(documentWrites).toHaveBeenCalledWith(
        `/documents/${acceptedSource.id}`,
        expect.objectContaining({ priority: acceptedTarget.priority })
      )
    );
    await expect(documentWrites).toHaveBeenCalledTimes(1);
  });
}

async function playOwnBandSubgroupDrop(
  canvasElement: HTMLElement,
  {
    movedId,
    otherBandRowId,
    ownBandRowId,
    writePath,
  }: {
    movedId: string;
    otherBandRowId: string;
    ownBandRowId: string;
    writePath: string;
  }
): Promise<void> {
  const handle = await findRowDragHandle(
    await findStoryGridRowById(canvasElement, movedId)
  );
  await expect(
    dragOntoGroupHeader(handle, bandHeaderOfRow(canvasElement, otherBandRowId))
  ).toBe(false);
  await expect(
    dragOntoGroupHeader(handle, bandHeaderOfRow(canvasElement, ownBandRowId))
  ).toBe(true);
  await waitFor(() =>
    expect(priorityWrites).toHaveBeenNthCalledWith(
      1,
      writePath,
      expect.objectContaining({ priority: Priority.Urgent })
    )
  );
  await expect(priorityWrites).toHaveBeenCalledTimes(1);
  await expect(nonPriorityWriteKeys(priorityWrites.mock.calls[0]?.[1])).toEqual(
    []
  );
}

async function playNoProjectDetailHandle(
  canvasElement: HTMLElement
): Promise<void> {
  await waitFor(() => expect(projectDetailPermissionReads).toHaveBeenCalled());
  for (const id of PROJECT_DETAIL_ROW_IDS) {
    await findStoryGridRowById(canvasElement, id);
    await expect(bandHeaderOfRow(canvasElement, id)).toBeTruthy();
    await expect(rowDragHandle(storyGridRowById(canvasElement, id))).toBeNull();
  }
}

async function playNoHandle(
  canvasElement: HTMLElement,
  rows: readonly { id: string }[],
  grouped: boolean
): Promise<void> {
  for (const row of rows) {
    const painted = await findStoryGridRowById(canvasElement, row.id);
    await expect(rowDragHandle(painted)).toBeNull();
  }
  await expect(
    canvasElement.querySelectorAll("[data-grid-group-header]").length > 0
  ).toBe(grouped);
}

type StoryContext = Pick<
  Parameters<NonNullable<Story["play"]>>[0],
  "canvasElement" | "step"
>;

const DOCUMENTS_GROUPING_CELLS: WritableGroupingCells = {
  unwritable: artifactMatrixCell(
    "grouped by priority, no priority edit",
    SORTED_DOCUMENTS_BY_UNWRITABLE_PRIORITY,
    HandleState.Live
  ),
  writable: artifactMatrixCell(
    "grouped by priority",
    SORTED_DOCUMENTS_BY_PRIORITY,
    HandleState.Live
  ),
};

const ISSUES_GROUPING_CELLS: WritableGroupingCells = {
  unwritable: artifactMatrixCell(
    "grouped by project",
    SORTED_ISSUES_BY_PROJECT,
    HandleState.Live
  ),
  writable: artifactMatrixCell(
    "grouped by priority",
    SORTED_ISSUES_BY_PRIORITY,
    HandleState.Live
  ),
};
