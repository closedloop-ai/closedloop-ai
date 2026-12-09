import { Priority } from "@repo/api/src/types/common";
import {
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import { SessionsListSurfaceV2 } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import { BranchesListSurfaceV2 } from "@repo/app/branches/components/branches-list-surface-v2";
import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import { DateRange } from "@repo/app/shared/lib/format-utils";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { PRIORITY_LABELS } from "@repo/design-system/lib/vocabulary/priority-order";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, waitFor } from "storybook/test";
import {
  NEST_ONLY_PAGES,
  NEST_ONLY_PROJECT_ID,
  NestOnlyArtifactList,
  NestOnlyPage,
  nestOnlyPlacementRoutes,
  placementReads,
  placementWrites,
} from "../support/list-row-drag-artifact-fixtures";
import {
  BRANCHES_PRIORITY_DROP_FLAGS,
  branchesPriorityDropSurfaceProps,
  dragOntoGroupHeader,
  dragOntoRow,
  findRowDragHandle,
  findStoryGridRowById,
  PRIORITY_DROP_BRANCH_ROWS,
  PRIORITY_DROP_SESSION_ROWS,
  PRIORITY_DROP_SESSION_USAGE,
  PRIORITY_WRITE_ROUTES,
  pressRowDragHandle,
  priorityWrites,
  SESSIONS_GROUPED_BY_PRIORITY,
  storyGridRowById,
  storyGroupHeader,
} from "../support/list-row-drag-story-fixtures";

const meta = {
  title: "Composites/Shared/Artifact List/List Row Drop Targets",
  component: ProductGridTableV2,
  tags: ["stable", "autodocs"],
  parameters: { layout: "fullscreen" },
  beforeEach: () => {
    placementReads.mockClear();
    placementWrites.mockClear();
    priorityWrites.mockClear();
  },
} satisfies Meta;

// No controls: each story mounts one page's list with its own fixture rows and write route.

export default meta;

type Story = StoryObj;

const [LOW_SESSION, , URGENT_SESSION] = PRIORITY_DROP_SESSION_ROWS;
const [LOW_BRANCH, URGENT_BRANCH] = PRIORITY_DROP_BRANCH_ROWS;
if (!(LOW_SESSION && URGENT_SESSION && LOW_BRANCH && URGENT_BRANCH)) {
  throw new Error("List Row Drop Targets needs its priority fixture rows");
}

export const PriorityGroupDropSessions: Story = {
  parameters: { appCore: { apiRoutes: PRIORITY_WRITE_ROUTES } },
  render: () => (
    <SessionsListSurfaceV2
      className="h-screen"
      initialDateRange={DateRange.AllTime}
      initialGrouping={SESSIONS_GROUPED_BY_PRIORITY}
      rows={[...PRIORITY_DROP_SESSION_ROWS]}
      usage={PRIORITY_DROP_SESSION_USAGE}
    />
  ),
  play: ({ canvasElement }) =>
    playPriorityGroupDrop(canvasElement, {
      bodyRowId: URGENT_SESSION.id,
      rowId: LOW_SESSION.id,
      rowLabel: LOW_SESSION.name,
      writePath: `/agent-sessions/${LOW_SESSION.id}`,
    }),
};

export const PriorityGroupDropBranches: Story = {
  parameters: {
    appCore: {
      apiRoutes: PRIORITY_WRITE_ROUTES,
      enabledFlags: BRANCHES_PRIORITY_DROP_FLAGS,
    },
  },
  render: () => (
    <div className="flex h-screen flex-col">
      <BranchesListSurfaceV2
        {...branchesPriorityDropSurfaceProps(PRIORITY_DROP_BRANCH_ROWS)}
      />
    </div>
  ),
  play: ({ canvasElement }) =>
    playPriorityGroupDrop(canvasElement, {
      bodyRowId: URGENT_BRANCH.id,
      rowId: LOW_BRANCH.id,
      rowLabel: LOW_BRANCH.branchName,
      writePath: `/branches/${LOW_BRANCH.artifactId}`,
    }),
};

export const DocumentsRowDropNestsOnly: Story = {
  parameters: {
    appCore: {
      apiRoutes: nestOnlyPlacementRoutes(NestOnlyPage.Documents),
    },
  },
  render: () => (
    <NestOnlyArtifactList
      page={NestOnlyPage.Documents}
      storyKey="list-row-drop-targets"
    />
  ),
  play: ({ canvasElement }) =>
    playNestOnlyDrop(canvasElement, NestOnlyPage.Documents),
};

export const IssuesRowDropNestsOnly: Story = {
  parameters: {
    appCore: {
      apiRoutes: nestOnlyPlacementRoutes(NestOnlyPage.Issues),
    },
  },
  render: () => (
    <NestOnlyArtifactList
      page={NestOnlyPage.Issues}
      storyKey="list-row-drop-targets"
    />
  ),
  play: ({ canvasElement }) =>
    playNestOnlyDrop(canvasElement, NestOnlyPage.Issues),
};

async function playNestOnlyDrop(
  canvasElement: HTMLElement,
  page: NestOnlyPage
): Promise<void> {
  const { source, target } = NEST_ONLY_PAGES[page];
  const sourceRow = await findStoryGridRowById(canvasElement, source.id);
  const targetRow = storyGridRowById(canvasElement, target.id);
  await expect(sourceRow).not.toHaveAttribute("draggable", "true");
  const handle = await findRowDragHandle(sourceRow);
  await expect(handle).toHaveAccessibleName(
    manualReorderHandleLabel(source.slug)
  );
  await pressRowDragHandle(handle, () => placementReads.mock.calls.length > 0);

  await expect(dragOntoRow(sourceRow, targetRow, "inside")).toBeNull();
  await expect(dragOntoRow(handle, targetRow, "before")).toBeNull();
  await expect(dragOntoRow(handle, targetRow, "inside")).toBe(
    ProjectArtifactPlacementPosition.Inside
  );

  await waitFor(() => expect(placementWrites).toHaveBeenCalledTimes(1));
  await expect(placementWrites).toHaveBeenCalledWith(
    expect.objectContaining({
      destinationProjectId: NEST_ONLY_PROJECT_ID,
      position: ProjectArtifactPlacementPosition.Inside,
      source: ProjectArtifactPlacementSource.Pointer,
      sourceArtifactIds: [source.id],
      targetArtifactId: target.id,
    })
  );
}

async function playPriorityGroupDrop(
  canvasElement: HTMLElement,
  {
    bodyRowId,
    rowId,
    rowLabel,
    writePath,
  }: { bodyRowId: string; rowId: string; rowLabel: string; writePath: string }
): Promise<void> {
  const handle = await findRowDragHandle(
    await findStoryGridRowById(canvasElement, rowId)
  );
  await expect(handle).toHaveAccessibleName(manualReorderHandleLabel(rowLabel));
  dragOntoGroupHeader(
    storyGridRowById(canvasElement, bodyRowId),
    storyGroupHeader(canvasElement, PRIORITY_LABELS.LOW)
  );
  await expect(
    dragOntoGroupHeader(
      handle,
      storyGroupHeader(canvasElement, PRIORITY_LABELS.URGENT)
    )
  ).toBe(true);
  await waitFor(() =>
    expect(priorityWrites).toHaveBeenNthCalledWith(
      1,
      writePath,
      expect.objectContaining({
        expectedPriority: Priority.Low,
        priority: Priority.Urgent,
      })
    )
  );
  await expect(priorityWrites).toHaveBeenCalledTimes(1);
}
