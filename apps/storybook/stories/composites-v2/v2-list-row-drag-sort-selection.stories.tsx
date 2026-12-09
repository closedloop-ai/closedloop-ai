import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import { Priority } from "@repo/api/src/types/common";
import { ProjectStatus } from "@repo/api/src/types/project";
import { ProjectArtifactPlacementPosition } from "@repo/api/src/types/project-artifact-placement";
import { SessionsListSurfaceV2 } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import { projectBulkRow } from "@repo/app/projects/lib/project-bulk-row";
import { PROJECT_NOUN } from "@repo/app/projects/lib/project-noun";
import {
  BULK_NEST_ACTION_LABEL,
  BULK_REORDER_ACTION_LABEL,
  BULK_STATUS_ACTION_LABEL,
  bulkGroupPairLabel,
} from "@repo/app/shared/bulk-actions/bulk-selection-copy";
import {
  approvedMixedBulkActionCopy,
  mixedBulkActionCopy,
} from "@repo/app/shared/bulk-actions/mixed-action-confirmation";
import { documentBulkKind } from "@repo/app/shared/bulk-actions/row-kind";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import { DateRange } from "@repo/app/shared/lib/format-utils";
import { PRIORITY_COLUMN_LABEL } from "@repo/app/shared/lib/priority-constants";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import {
  type ArtifactListCase,
  ArtifactListCaseView,
  DECISION_PLACEMENT_QUERY_DATA,
  DECISION_PLACEMENT_ROUTES,
  DOCUMENT_WRITE_ROUTES,
  decisionPlacementWrites,
  documentWrites,
  mixedSelectionByStatusCase,
  mixedSelectionBySubgroupCase,
  mixedSelectionNestCase,
  NEST_ONLY_PAGES,
  NestOnlyArtifactList,
  NestOnlyPage,
  nestOnlyPlacementRoutes,
  placementReads,
  placementWrites,
  SELECTION_DOCUMENTS_BY_PRIORITY,
  SORTED_DOCUMENTS_BY_PRIORITY,
  SORTED_ISSUES_BY_PRIORITY,
} from "../support/list-row-drag-artifact-fixtures";
import {
  applyProjectListView,
  bandHeaderOfRow,
  MIXED_PROJECT_ROWS,
  MixedSelectionProjectList,
  PROJECT_DETAIL_HELD_CHILD_PAGE_ROUTE,
  PROJECT_DETAIL_MIXED_TREE,
  PROJECT_DETAIL_PARTIAL_CHILDREN_TREE,
  PROJECT_DETAIL_PLACEMENT_WRITE_ROUTE,
  PROJECT_DETAIL_ROW_IDS,
  ProjectDetailList,
  projectDetailRoutes,
  projectGroupChanges,
  SESSIONS_BY_PRIORITY,
  SESSIONS_STORY_FAVORITES,
  SORTED_PROJECT_HIGH,
  SORTED_PROJECT_LOW,
  SortedProjectList,
} from "../support/list-row-drag-decision-fixtures";
import {
  dragOntoGroupHeader,
  dragOntoGroupHeaderReadingChip,
  dragOntoRow,
  findRowDragHandle,
  findStoryGridRowById,
  PRIORITY_DROP_SESSION_ROWS,
  PRIORITY_DROP_SESSION_USAGE,
  PRIORITY_WRITE_ROUTES,
  priorityWrites,
  rangeDragAcrossRows,
  requireRowDragHandle,
  selectedStoryRowIds,
  storyGridRowById,
} from "../support/list-row-drag-story-fixtures";

const meta = {
  title: "Composites/Shared/Artifact List/List Row Drag Sort And Selection",
  component: ProductGridTableV2,
  tags: ["stable", "autodocs"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => {
    decisionPlacementWrites.mockClear();
    documentWrites.mockClear();
    placementReads.mockClear();
    placementWrites.mockClear();
    priorityWrites.mockClear();
    projectGroupChanges.mockClear();
  },
} satisfies Meta;

// No controls: each story pins one ruled drag decision on a page's own list and fixture rows.

export default meta;

type Story = StoryObj;

export const SortedListTakesNestAndFieldDropsDocuments: Story = {
  parameters: {
    appCore: {
      apiRoutes: [...DOCUMENT_WRITE_ROUTES, ...DECISION_PLACEMENT_ROUTES],
      queryData: DECISION_PLACEMENT_QUERY_DATA,
    },
  },
  render: () => <ArtifactListCaseView list={SORTED_DOCUMENTS_BY_PRIORITY} />,
  play: ({ canvasElement }) =>
    playSortedNestAndFieldDrop(canvasElement, SORTED_DOCUMENTS_BY_PRIORITY),
};

export const SortedListTakesNestAndFieldDropsIssues: Story = {
  parameters: {
    appCore: {
      apiRoutes: [...DOCUMENT_WRITE_ROUTES, ...DECISION_PLACEMENT_ROUTES],
      queryData: DECISION_PLACEMENT_QUERY_DATA,
    },
  },
  render: () => <ArtifactListCaseView list={SORTED_ISSUES_BY_PRIORITY} />,
  play: ({ canvasElement }) =>
    playSortedNestAndFieldDrop(canvasElement, SORTED_ISSUES_BY_PRIORITY),
};

export const SortedProjectListTakesBandDrop: Story = {
  render: () => <SortedProjectList />,
  play: async ({ canvasElement }) => {
    await applyProjectListView(canvasElement);
    const handle = await findRowDragHandle(
      await findStoryGridRowById(canvasElement, SORTED_PROJECT_HIGH.id)
    );
    await expect(handle).toBeEnabled();
    await expect(
      dragOntoGroupHeader(
        handle,
        await waitFor(() =>
          bandHeaderOfRow(canvasElement, SORTED_PROJECT_LOW.id)
        )
      )
    ).toBe(true);
    await expect(projectGroupChanges).toHaveBeenCalledTimes(1);
    await expect(projectGroupChanges).toHaveBeenCalledWith(
      { ...SORTED_PROJECT_HIGH, priority: Priority.Low },
      SORTED_PROJECT_HIGH
    );
  },
};

export const SortedProjectDetailsBandDropWritesFieldOnly: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        ...projectDetailRoutes(true),
        ...DOCUMENT_WRITE_ROUTES,
        PROJECT_DETAIL_PLACEMENT_WRITE_ROUTE,
      ],
    },
  },
  render: () => <ProjectDetailList sorted />,
  play: async ({ canvasElement }) => {
    const [source, target] = PROJECT_DETAIL_ROW_IDS;
    if (!(source && target)) {
      throw new Error("Project Details needs two rows");
    }
    await findStoryGridRowById(canvasElement, source);
    const handle = await waitFor(() =>
      requireRowDragHandle(storyGridRowById(canvasElement, source))
    );
    await expect(
      dragOntoGroupHeader(handle, bandHeaderOfRow(canvasElement, target))
    ).toBe(true);
    await waitFor(() => expect(documentWrites).toHaveBeenCalledTimes(1));
    await expect(documentWrites.mock.calls[0]?.[0]).toBe(
      `/documents/${source}`
    );
    await expect(documentWrites.mock.calls[0]?.[1]).toHaveProperty("status");
    await expect(placementWrites).not.toHaveBeenCalled();
  },
};

export const SortedUngroupedProjectDetailsNestsNotReorders: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        ...projectDetailRoutes(true),
        PROJECT_DETAIL_PLACEMENT_WRITE_ROUTE,
      ],
    },
  },
  render: () => <ProjectDetailList grouped={false} sorted />,
  play: async ({ canvasElement }) => {
    const [source, target] = PROJECT_DETAIL_ROW_IDS;
    if (!(source && target)) {
      throw new Error("Project Details needs two rows");
    }
    await findStoryGridRowById(canvasElement, source);
    const handle = await waitFor(() =>
      requireRowDragHandle(storyGridRowById(canvasElement, source))
    );
    await expect(
      dragOntoRow(
        handle,
        storyGridRowById(canvasElement, target),
        ProjectArtifactPlacementPosition.Before
      )
    ).toBeNull();
    await expect(placementWrites).not.toHaveBeenCalled();
    await expect(
      dragOntoRow(
        handle,
        storyGridRowById(canvasElement, target),
        ProjectArtifactPlacementPosition.Inside
      )
    ).toBe(ProjectArtifactPlacementPosition.Inside);
    await waitFor(() => expect(placementWrites).toHaveBeenCalledTimes(1));
    await expect(placementWrites).toHaveBeenCalledWith(
      expect.objectContaining({
        position: ProjectArtifactPlacementPosition.Inside,
        sourceArtifactIds: [source],
        targetArtifactId: target,
      })
    );
  },
};

export const SortedNestWaitsForTargetChildrenProjectDetails: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        ...projectDetailRoutes(true),
        PROJECT_DETAIL_HELD_CHILD_PAGE_ROUTE,
        PROJECT_DETAIL_PLACEMENT_WRITE_ROUTE,
      ],
    },
  },
  render: () => (
    <ProjectDetailList
      grouped={false}
      sorted
      tree={PROJECT_DETAIL_PARTIAL_CHILDREN_TREE}
    />
  ),
  play: async ({ canvasElement }) => {
    const [source, target] = PROJECT_DETAIL_ROW_IDS;
    if (!(source && target)) {
      throw new Error("Project Details needs two rows");
    }
    await findStoryGridRowById(canvasElement, source);
    const handle = await waitFor(() =>
      requireRowDragHandle(storyGridRowById(canvasElement, source))
    );
    await expect(
      dragOntoRow(
        handle,
        storyGridRowById(canvasElement, target),
        ProjectArtifactPlacementPosition.Inside
      )
    ).toBeNull();
    await expect(placementWrites).not.toHaveBeenCalled();
  },
};

export const UnsortedProjectDetailsTakesBandDrop: Story = {
  parameters: { appCore: { apiRoutes: projectDetailRoutes(true) } },
  render: () => <ProjectDetailList sorted={false} />,
  play: async ({ canvasElement }) => {
    const [source, target] = PROJECT_DETAIL_ROW_IDS;
    if (!(source && target)) {
      throw new Error("Project Details needs two rows");
    }
    await findStoryGridRowById(canvasElement, source);
    const handle = await waitFor(() =>
      requireRowDragHandle(storyGridRowById(canvasElement, source))
    );
    await expect(
      dragOntoGroupHeader(handle, bandHeaderOfRow(canvasElement, target))
    ).toBe(true);
  },
};

export const SelectedHandleCarriesSelectionIntoBandDocuments: Story = {
  parameters: { appCore: { apiRoutes: DOCUMENT_WRITE_ROUTES } },
  render: () => <ArtifactListCaseView list={SELECTION_DOCUMENTS_BY_PRIORITY} />,
  play: async ({ canvasElement }) => {
    const [first, second, , high] = SELECTION_DOCUMENTS_BY_PRIORITY.documents;
    if (!(first && second && high)) {
      throw new Error("the selection list needs its four rows");
    }
    await selectRows(canvasElement, [first.id, second.id]);
    await playBandDropWrites(canvasElement, {
      draggedId: second.id,
      targetBandRowId: high.id,
      writtenIds: [first.id, second.id],
    });
  },
};

export const UnselectedHandleMovesOnlyItselfIntoBandDocuments: Story = {
  parameters: { appCore: { apiRoutes: DOCUMENT_WRITE_ROUTES } },
  render: () => <ArtifactListCaseView list={SELECTION_DOCUMENTS_BY_PRIORITY} />,
  play: async ({ canvasElement }) => {
    const [first, second, third, high] =
      SELECTION_DOCUMENTS_BY_PRIORITY.documents;
    if (!(first && second && third && high)) {
      throw new Error("the selection list needs its four rows");
    }
    await selectRows(canvasElement, [first.id, second.id]);
    await playBandDropWrites(canvasElement, {
      draggedId: third.id,
      targetBandRowId: high.id,
      writtenIds: [third.id],
    });
  },
};

export const MixedSelectionBandDropAsksFirstIssues: Story = {
  parameters: { appCore: { apiRoutes: DOCUMENT_WRITE_ROUTES } },
  render: () => <ArtifactListCaseView list={MIXED_SELECTION_ISSUES} />,
  play: ({ canvasElement }) =>
    playMixedSelectionBandDrop(canvasElement, MIXED_SELECTION_ISSUES),
};

export const MixedSelectionBandDropAsksFirstDocuments: Story = {
  parameters: { appCore: { apiRoutes: DOCUMENT_WRITE_ROUTES } },
  render: () => <ArtifactListCaseView list={MIXED_SELECTION_DOCUMENTS} />,
  play: ({ canvasElement }) =>
    playMixedSelectionBandDrop(canvasElement, MIXED_SELECTION_DOCUMENTS),
};

export const MixedSelectionNestAsksFirstIssues: Story = {
  parameters: {
    appCore: {
      apiRoutes: DECISION_PLACEMENT_ROUTES,
      queryData: DECISION_PLACEMENT_QUERY_DATA,
    },
  },
  render: () => <ArtifactListCaseView list={MIXED_NEST_ISSUES} />,
  play: ({ canvasElement }) =>
    playMixedSelectionNest(canvasElement, MIXED_NEST_ISSUES),
};

export const MixedSelectionNestAsksFirstDocuments: Story = {
  parameters: {
    appCore: {
      apiRoutes: DECISION_PLACEMENT_ROUTES,
      queryData: DECISION_PLACEMENT_QUERY_DATA,
    },
  },
  render: () => <ArtifactListCaseView list={MIXED_NEST_DOCUMENTS} />,
  play: ({ canvasElement }) =>
    playMixedSelectionNest(canvasElement, MIXED_NEST_DOCUMENTS),
};

export const MixedSelectionReorderAsksFirstProjectDetails: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        ...projectDetailRoutes(true),
        PROJECT_DETAIL_PLACEMENT_WRITE_ROUTE,
      ],
    },
  },
  render: () => (
    <ProjectDetailList
      grouped={false}
      sorted={false}
      tree={PROJECT_DETAIL_MIXED_TREE}
    />
  ),
  play: ({ canvasElement }) =>
    playMixedProjectDetailsRowDrop(
      canvasElement,
      ProjectArtifactPlacementPosition.After,
      BULK_REORDER_ACTION_LABEL
    ),
};

export const MixedSelectionNestAsksFirstProjectDetails: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        ...projectDetailRoutes(true),
        PROJECT_DETAIL_PLACEMENT_WRITE_ROUTE,
      ],
    },
  },
  render: () => (
    <ProjectDetailList
      grouped={false}
      sorted={false}
      tree={PROJECT_DETAIL_MIXED_TREE}
    />
  ),
  play: ({ canvasElement }) =>
    playMixedProjectDetailsRowDrop(
      canvasElement,
      ProjectArtifactPlacementPosition.Inside,
      BULK_NEST_ACTION_LABEL
    ),
};

export const MixedSelectionBandDropAsksFirstProjectList: Story = {
  render: () => <MixedSelectionProjectList />,
  play: async ({ canvasElement }) => {
    await applyProjectListView(canvasElement);
    const [startedA, statusless, startedB, completed] = MIXED_PROJECT_ROWS;
    if (!(startedA && statusless && startedB && completed)) {
      throw new Error("the mixed Project List needs its four rows");
    }
    const handle = await findRowDragHandle(
      await findStoryGridRowById(canvasElement, startedA.id)
    );
    await expect(
      dragOntoGroupHeader(handle, bandHeaderOfRow(canvasElement, completed.id))
    ).toBe(true);
    const copy = mixedBulkActionCopy(PROJECT_NOUN)({
      actionLabel: BULK_STATUS_ACTION_LABEL,
      applicableRows: [projectBulkRow(startedA), projectBulkRow(startedB)],
      execute: () => Promise.resolve(true),
      inapplicableRows: [projectBulkRow(statusless)],
      selectedRows: [startedA, statusless, startedB].map(projectBulkRow),
    });
    const dialog = within(
      await within(canvasElement.ownerDocument.body).findByRole("dialog")
    );
    await expect(
      dialog.getByRole("heading", { name: copy.title })
    ).toBeVisible();
    await expect(projectGroupChanges).not.toHaveBeenCalled();
    await userEvent.click(
      dialog.getByRole("button", { name: copy.proceedLabel })
    );
    await waitFor(() => expect(projectGroupChanges).toHaveBeenCalledTimes(2));
    await expect(projectGroupChanges).toHaveBeenCalledWith(
      { ...startedA, status: ProjectStatus.Completed },
      startedA
    );
    await expect(projectGroupChanges).toHaveBeenCalledWith(
      { ...startedB, status: ProjectStatus.Completed },
      startedB
    );
  },
};

export const MixedSelectionSubgroupDropAsksFirstIssues: Story = {
  parameters: { appCore: { apiRoutes: DOCUMENT_WRITE_ROUTES } },
  render: () => <ArtifactListCaseView list={MIXED_SUBGROUP_ISSUES} />,
  play: ({ canvasElement }) =>
    playMixedSelectionBandDrop(
      canvasElement,
      MIXED_SUBGROUP_ISSUES,
      { priority: Priority.High },
      STATUS_THEN_PRIORITY_ACTION
    ),
};

export const MixedSelectionSubgroupDropAsksFirstDocuments: Story = {
  parameters: { appCore: { apiRoutes: DOCUMENT_WRITE_ROUTES } },
  render: () => <ArtifactListCaseView list={MIXED_SUBGROUP_DOCUMENTS} />,
  play: ({ canvasElement }) =>
    playMixedSelectionBandDrop(
      canvasElement,
      MIXED_SUBGROUP_DOCUMENTS,
      { priority: Priority.High },
      STATUS_THEN_PRIORITY_ACTION
    ),
};

export const BodyDragSelectsRangeSessions: Story = {
  parameters: { appCore: { apiRoutes: PRIORITY_WRITE_ROUTES } },
  render: () => <SelectableSessionsList />,
  play: async ({ canvasElement }) => {
    const [first, second] = PRIORITY_DROP_SESSION_ROWS;
    if (!(first && second)) {
      throw new Error("the Sessions list needs two rows");
    }
    await selectRows(canvasElement, [first.id, second.id]);
  },
};

export const BodyDragSelectsRangeDocuments: Story = {
  parameters: {
    appCore: { apiRoutes: nestOnlyPlacementRoutes(NestOnlyPage.Documents) },
  },
  render: () => (
    <NestOnlyArtifactList
      page={NestOnlyPage.Documents}
      storyKey="list-row-drag-sort-selection-range"
    />
  ),
  play: ({ canvasElement }) => {
    const { source, target } = NEST_ONLY_PAGES[NestOnlyPage.Documents];
    return selectRows(canvasElement, [source.id, target.id]);
  },
};

export const BodyDragSelectsRangeIssues: Story = {
  parameters: {
    appCore: { apiRoutes: nestOnlyPlacementRoutes(NestOnlyPage.Issues) },
  },
  render: () => (
    <NestOnlyArtifactList
      page={NestOnlyPage.Issues}
      storyKey="list-row-drag-sort-selection-range"
    />
  ),
  play: ({ canvasElement }) => {
    const { source, target } = NEST_ONLY_PAGES[NestOnlyPage.Issues];
    return selectRows(canvasElement, [source.id, target.id]);
  },
};

function SelectableSessionsList() {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  return (
    <SessionsListSurfaceV2
      className="h-screen"
      favorites={SESSIONS_STORY_FAVORITES}
      initialDateRange={DateRange.AllTime}
      initialGrouping={SESSIONS_BY_PRIORITY}
      rows={[...PRIORITY_DROP_SESSION_ROWS]}
      selection={{ onChange: setSelectedIds, selectedIds }}
      usage={PRIORITY_DROP_SESSION_USAGE}
    />
  );
}

async function playSortedNestAndFieldDrop(
  canvasElement: HTMLElement,
  list: ArtifactListCase
): Promise<void> {
  const [source, sameBand, otherBand] = list.documents;
  if (!(source && sameBand && otherBand)) {
    throw new Error("the sorted list needs three rows");
  }
  const handle = await findRowDragHandle(
    await findStoryGridRowById(canvasElement, source.id)
  );
  await expect(handle).toBeEnabled();
  await expect(
    dragOntoRow(
      handle,
      await findStoryGridRowById(canvasElement, sameBand.id),
      ProjectArtifactPlacementPosition.Before
    )
  ).toBeNull();
  await expect(
    dragOntoRow(
      handle,
      await findStoryGridRowById(canvasElement, sameBand.id),
      ProjectArtifactPlacementPosition.Inside
    )
  ).toBe(ProjectArtifactPlacementPosition.Inside);
  await waitFor(() => expect(decisionPlacementWrites).toHaveBeenCalledTimes(1));
  await expect(decisionPlacementWrites).toHaveBeenCalledWith(
    expect.objectContaining({
      position: ProjectArtifactPlacementPosition.Inside,
      sourceArtifactIds: [source.id],
      targetArtifactId: sameBand.id,
    })
  );
  await expect(
    dragOntoGroupHeader(handle, bandHeaderOfRow(canvasElement, otherBand.id))
  ).toBe(true);
  await waitFor(() =>
    expect(documentWrites).toHaveBeenCalledWith(
      `/documents/${source.id}`,
      expect.objectContaining({ priority: otherBand.priority })
    )
  );
  await expect(decisionPlacementWrites).toHaveBeenCalledTimes(1);
  await expect(documentWrites.mock.calls).toEqual([
    [
      `/documents/${source.id}`,
      expect.objectContaining({ priority: otherBand.priority }),
    ],
  ]);
}

async function playBandDropWrites(
  canvasElement: HTMLElement,
  {
    draggedId,
    targetBandRowId,
    writtenIds,
  }: { draggedId: string; targetBandRowId: string; writtenIds: string[] }
): Promise<void> {
  const handle = await findRowDragHandle(
    await findStoryGridRowById(canvasElement, draggedId)
  );
  const { chipCount, targeted } = dragOntoGroupHeaderReadingChip(
    handle,
    bandHeaderOfRow(canvasElement, targetBandRowId)
  );
  await expect(targeted).toBe(true);
  await expect(chipCount).toBe(
    writtenIds.length > 1 ? String(writtenIds.length) : null
  );
  await waitFor(() =>
    expect(documentWrites).toHaveBeenCalledTimes(writtenIds.length)
  );
  for (const id of writtenIds) {
    await expect(documentWrites).toHaveBeenCalledWith(
      `/documents/${id}`,
      expect.objectContaining({ priority: Priority.High })
    );
  }
}

async function playMixedSelectionBandDrop(
  canvasElement: HTMLElement,
  list: ArtifactListCase,
  subgroupWrite: { priority: Priority } | Record<string, never> = {},
  actionLabel = BULK_STATUS_ACTION_LABEL
): Promise<void> {
  const [open, locked, target] = list.documents;
  if (!(open && locked && target)) {
    throw new Error("the mixed selection list needs its three rows");
  }
  await findStoryGridRowById(canvasElement, open.id);
  await rangeDragAcrossRows([
    ...canvasElement.querySelectorAll<HTMLElement>("[data-grid-row-id]"),
  ]);
  await waitFor(() =>
    expect(selectedStoryRowIds(canvasElement).sort()).toEqual(
      list.documents.map((document) => document.id).sort()
    )
  );
  const handle = await findRowDragHandle(
    await findStoryGridRowById(canvasElement, open.id)
  );
  await expect(
    dragOntoGroupHeader(handle, bandHeaderOfRow(canvasElement, target.id))
  ).toBe(true);
  const bulkRow = (document: (typeof list.documents)[number]) => ({
    id: document.id,
    kind: documentBulkKind(document.type),
    label: document.title,
  });
  const copy = approvedMixedBulkActionCopy({
    actionLabel,
    applicableRows: [bulkRow(open), bulkRow(target)],
    execute: () => Promise.resolve(true),
    inapplicableRows: [bulkRow(locked)],
    selectedRows: list.documents.map(bulkRow),
  });
  const dialog = within(
    await within(canvasElement.ownerDocument.body).findByRole("dialog")
  );
  await expect(dialog.getByRole("heading", { name: copy.title })).toBeVisible();
  await expect(dialog.getByRole("listitem")).toHaveTextContent(
    copy.formatInapplicableRow(bulkRow(locked))
  );
  await expect(documentWrites).not.toHaveBeenCalled();
  await userEvent.click(
    dialog.getByRole("button", { name: copy.proceedLabel })
  );
  await waitFor(() => expect(documentWrites).toHaveBeenCalledTimes(1));
  await expect(documentWrites).toHaveBeenCalledWith(
    `/documents/${open.id}`,
    expect.objectContaining({ status: target.status, ...subgroupWrite })
  );
}

const MIXED_SELECTION_ISSUES = mixedSelectionByStatusCase(ArtifactKind.Issue);
const MIXED_SELECTION_DOCUMENTS = mixedSelectionByStatusCase(
  ArtifactKind.Document
);
const EXPAND_ROW_LABEL = "Expand row";
const MIXED_NEST_ISSUES = mixedSelectionNestCase(ArtifactKind.Issue);
const MIXED_NEST_DOCUMENTS = mixedSelectionNestCase(ArtifactKind.Document);

async function playMixedSelectionNest(
  canvasElement: HTMLElement,
  list: ArtifactListCase
): Promise<void> {
  const [open, elsewhere, target] = list.documents;
  if (!(open && elsewhere && target)) {
    throw new Error("the mixed nest list needs its three rows");
  }
  await selectRows(canvasElement, [open.id, elsewhere.id]);
  const handle = await findRowDragHandle(
    await findStoryGridRowById(canvasElement, open.id)
  );
  await expect(
    dragOntoRow(
      handle,
      await findStoryGridRowById(canvasElement, target.id),
      ProjectArtifactPlacementPosition.Inside
    )
  ).toBe(ProjectArtifactPlacementPosition.Inside);
  const bulkRow = (document: (typeof list.documents)[number]) => ({
    id: document.id,
    kind: documentBulkKind(document.type),
    label: document.title,
  });
  const copy = approvedMixedBulkActionCopy({
    actionLabel: BULK_NEST_ACTION_LABEL,
    applicableRows: [bulkRow(open)],
    execute: () => Promise.resolve(true),
    inapplicableRows: [bulkRow(elsewhere)],
    selectedRows: [open, elsewhere].map(bulkRow),
  });
  const dialog = within(
    await within(canvasElement.ownerDocument.body).findByRole("dialog")
  );
  await expect(dialog.getByRole("heading", { name: copy.title })).toBeVisible();
  await expect(decisionPlacementWrites).not.toHaveBeenCalled();
  await userEvent.click(
    dialog.getByRole("button", { name: copy.proceedLabel })
  );
  await waitFor(() => expect(decisionPlacementWrites).toHaveBeenCalledTimes(1));
  await expect(decisionPlacementWrites).toHaveBeenCalledWith(
    expect.objectContaining({
      position: ProjectArtifactPlacementPosition.Inside,
      sourceArtifactIds: [open.id],
      targetArtifactId: target.id,
    })
  );
}

async function playMixedProjectDetailsRowDrop(
  canvasElement: HTMLElement,
  position:
    | typeof ProjectArtifactPlacementPosition.After
    | typeof ProjectArtifactPlacementPosition.Inside,
  actionLabel: string
): Promise<void> {
  const [source, locked] = PROJECT_DETAIL_MIXED_TREE.nodes.map(
    (node) => node.root
  );
  const target = PROJECT_DETAIL_MIXED_TREE.nodes[1]?.children[0];
  if (!(source && locked && target)) {
    throw new Error("the mixed Project Details tree needs its three rows");
  }
  await findStoryGridRowById(canvasElement, source.id);
  const disclosure = within(
    storyGridRowById(canvasElement, locked.id)
  ).queryByRole("button", { name: EXPAND_ROW_LABEL });
  if (disclosure) {
    await userEvent.click(disclosure);
  }
  await findStoryGridRowById(canvasElement, target.id);
  await selectRows(canvasElement, [source.id, locked.id]);
  const handle = await waitFor(() =>
    requireRowDragHandle(storyGridRowById(canvasElement, source.id))
  );
  await expect(
    dragOntoRow(handle, storyGridRowById(canvasElement, target.id), position)
  ).toBe(position);
  const bulkRow = (artifact: typeof source) => ({
    id: artifact.id,
    kind: ArtifactBulkKind.Document,
    label: artifact.name,
  });
  const copy = approvedMixedBulkActionCopy({
    actionLabel,
    applicableRows: [bulkRow(source)],
    execute: () => Promise.resolve(true),
    inapplicableRows: [bulkRow(locked)],
    selectedRows: [source, locked].map(bulkRow),
  });
  const dialog = within(
    await within(canvasElement.ownerDocument.body).findByRole("dialog")
  );
  await expect(dialog.getByRole("heading", { name: copy.title })).toBeVisible();
  await expect(placementWrites).not.toHaveBeenCalled();
  await userEvent.click(
    dialog.getByRole("button", { name: copy.proceedLabel })
  );
  await waitFor(() => expect(placementWrites).toHaveBeenCalledTimes(1));
  await expect(placementWrites).toHaveBeenCalledWith(
    expect.objectContaining({
      position,
      sourceArtifactIds: [source.id],
      targetArtifactId: target.id,
    })
  );
}

const STATUS_THEN_PRIORITY_ACTION = bulkGroupPairLabel(
  BULK_STATUS_ACTION_LABEL,
  PRIORITY_COLUMN_LABEL
);
const MIXED_SUBGROUP_ISSUES = mixedSelectionBySubgroupCase(ArtifactKind.Issue);
const MIXED_SUBGROUP_DOCUMENTS = mixedSelectionBySubgroupCase(
  ArtifactKind.Document
);

async function selectRows(
  canvasElement: HTMLElement,
  ids: readonly string[]
): Promise<void> {
  const rows = await Promise.all(
    ids.map((id) => findStoryGridRowById(canvasElement, id))
  );
  await expect(selectedStoryRowIds(canvasElement)).toEqual([]);
  await rangeDragAcrossRows(rows);
  await waitFor(() => expect(selectedStoryRowIds(canvasElement)).toEqual(ids));
}
