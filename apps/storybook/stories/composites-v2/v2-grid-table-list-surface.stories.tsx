import { selectionSentence } from "@repo/app/shared/components/generic-artifact-surface/bulk-action-bar";
import { GridInteractionArtifactListSurface } from "@repo/app/shared/components/generic-artifact-surface/preview/components/grid-interaction-artifact-list-surface";
import { genericArtifacts } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { PagedListLoading } from "@repo/app/shared/components/paged-list-loading";
import {
  TagPlusIcon,
  TagXIcon,
} from "@repo/app/tags/components/tag-action-icons";
import {
  BULK_REMOVE_TAG_ACTION_LABEL,
  BULK_TAG_ACTION_LABEL,
} from "@repo/app/tags/lib/bulk-tag-labels";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import {
  GRID_TABLE_METRIC_BAND_TEST_ID,
  GRID_TABLE_METRIC_CARD_CLASS,
  GRID_TABLE_PAGINATION_BAND_TEST_ID,
  GRID_TABLE_SCROLL_BAND_TEST_ID,
  GridTableListSurface,
  GridTableListSurfaceBandChrome,
  GridTableListSurfaceBulkFlow,
  GridTableListSurfaceBulkPlacement,
  GridTableListSurfaceMetricsPlacement,
  GridTableListSurfaceRootChrome,
  GridTableListSurfaceScrollChrome,
  GridTableMetricStrip,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import { GridTableToolbar } from "@repo/design-system/components/ui/grid-table-toolbar";
import { GridTableV2 } from "@repo/design-system/components/ui/grid-table-v2";
import { GridTableV2Card } from "@repo/design-system/components/ui/grid-table-v2-card";
import { Input } from "@repo/design-system/components/ui/input";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  TableBulkActionBar,
  TableBulkActionButton,
} from "@repo/design-system/components/ui/table-bulk-action-bar";
import { TablePagination } from "@repo/design-system/components/ui/table-pagination-v2";
import { CARD_FALLBACK_BREAKPOINT } from "@repo/design-system/lib/column-order";
import { GridInteractionState } from "@repo/design-system/lib/grid-interaction-contract";
import type { Meta, StoryObj } from "@storybook/react";
import { AlertCircleIcon, InboxIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import {
  Band,
  CanonicalArtifactListContractStory,
  EMPTY_TITLE,
  ERROR_TITLE,
  hasBrowserLayout,
  LAYOUT_ARG_TYPES,
  ListSurfaceStory,
  LOADING_LABEL,
  MEASURED_ROWS,
  METRIC_LABELS,
  MeasuredListSurfaceStory,
  NarrowSelectionTable,
  RESULTS_MARKER,
  RETRY_LABEL,
  ROW_LABELS,
  Rows,
  rootOf,
  SELECTED_COUNT,
  SelectionRailStory,
  STORY_TABLE_COLUMN_IDS,
  STORY_TABLE_TRACKS,
  StoryMetrics,
  StoryPagination,
  StoryTable,
  StoryToolbar,
  SurfaceState,
  TOOLBAR_LABEL,
} from "../support/grid-table-list-surface-story-fixtures";
import {
  BULK_MENU_ARG_TYPES,
  BULK_MENU_OPTIONS,
  type BulkActionMenuArgs,
  BulkActionMenuDemo,
} from "../support/grid-table-v2-bulk-action-menu-demo";
import {
  createPointerContractDataTransfer,
  PointerContractGridStory,
  pointerContractEvent,
} from "../support/grid-table-v2-pointer-contract-story";
import {
  ROW_CONTEXT_MENU_ARG_TYPES,
  ROW_MENU_DEMO_CHOSEN_TEST_ID,
  RowContextMenuDemo,
  type RowContextMenuDemoArgs,
} from "../support/grid-table-v2-row-context-menu-demo";
import { rightClickRow } from "../support/row-context-menu-pointer";

const meta = {
  title: "Composites/Shared/Artifact List/Grid Table List Surface",
  component: GridTableListSurface,
  tags: ["stable", "autodocs"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof GridTableListSurface>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { table: null, toolbar: null },
  render: () => <ListSurfaceStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const scrollBand = canvas.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID);

    for (const label of ROW_LABELS) {
      await expect(scrollBand).toHaveTextContent(label);
    }

    await expect(
      scrollBand.contains(
        canvas.getByRole("searchbox", { name: TOOLBAR_LABEL })
      )
    ).toBe(false);
    await expect(
      scrollBand.contains(canvas.getByTestId(GRID_TABLE_METRIC_BAND_TEST_ID))
    ).toBe(false);
    await expect(
      scrollBand.contains(
        canvas.getByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
      )
    ).toBe(false);
  },
};

export const Loading: Story = {
  args: { table: null, toolbar: null },
  render: () => <ListSurfaceStory state="loading" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const scrollBand = canvas.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID);

    await expect(
      scrollBand.contains(canvas.getByLabelText(LOADING_LABEL))
    ).toBe(true);

    const search = canvas.getByRole("searchbox", { name: TOOLBAR_LABEL });
    await expect(search).toBeEnabled();
    await expect(scrollBand.contains(search)).toBe(false);
  },
};

export const Empty: Story = {
  args: { table: null, toolbar: null },
  render: () => <ListSurfaceStory state="empty" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.queryByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
    ).toBeNull();

    await expect(
      canvas
        .getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID)
        .contains(canvas.getByText(EMPTY_TITLE))
    ).toBe(true);
  },
};

export const LoadFailed: Story = {
  args: { table: null, toolbar: null },
  render: () => <ListSurfaceStory state="error" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const scrollBand = canvas.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID);

    await expect(
      canvas.queryByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
    ).toBeNull();
    await expect(scrollBand.contains(canvas.getByRole("alert"))).toBe(true);

    await expect(
      scrollBand.contains(
        canvas.getByRole("searchbox", { name: TOOLBAR_LABEL })
      )
    ).toBe(false);

    await userEvent.click(canvas.getByRole("button", { name: RETRY_LABEL }));
    await expect(
      await canvas.findByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
    ).toBeInTheDocument();
    await expect(canvas.queryByRole("alert")).toBeNull();
  },
};

export const Appending: Story = {
  args: { table: null, toolbar: null },
  render: () => <ListSurfaceStory state="appending" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const scrollBand = canvas.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID);
    for (const label of ROW_LABELS) {
      await expect(scrollBand).toHaveTextContent(label);
    }
    await expect(scrollBand.contains(canvas.getByText(LOADING_LABEL))).toBe(
      true
    );
    const loadingRows = scrollBand.querySelectorAll(
      "[data-paged-list-loading-row]"
    );
    await expect(loadingRows).toHaveLength(6);
    const retainedRow = scrollBand.querySelector("[data-story-table-row]");
    if (!(retainedRow instanceof globalThis.HTMLElement)) {
      throw new Error("Appending story did not render a retained table row");
    }
    const retainedTracks =
      globalThis.getComputedStyle(retainedRow).gridTemplateColumns;
    for (const row of loadingRows) {
      await expect(globalThis.getComputedStyle(row).gridTemplateColumns).toBe(
        retainedTracks
      );
      await expect(row.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
        4
      );
    }
    await expect(
      canvas.queryByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
    ).toBeNull();
  },
};

export const WithoutMetrics: Story = {
  args: { table: null, toolbar: null },
  render: () => <ListSurfaceStory metrics={null} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.queryByTestId(GRID_TABLE_METRIC_BAND_TEST_ID)
    ).toBeNull();

    await expect(
      canvas.getByRole("searchbox", { name: TOOLBAR_LABEL })
    ).toBeInTheDocument();
    await expect(
      canvas.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID)
    ).toBeInTheDocument();
  },
};

export const GroupedWithoutPagination: Story = {
  args: { table: null, toolbar: null },
  render: () => <ListSurfaceStory pagination={null} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.queryByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
    ).toBeNull();
    await expect(
      canvas.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID)
    ).toHaveTextContent(ROW_LABELS[0]);
  },
};

export const MeasuredCompact: Story = {
  args: { table: null, toolbar: null },
  render: () => (
    <MeasuredListSurfaceStory
      initialMode="compact"
      initialWidth={CARD_FALLBACK_BREAKPOINT - 1}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const host = canvas.getByTestId("grid-table-measured-width-host");
    await expect(host).toHaveAttribute(
      "style",
      `width: ${CARD_FALLBACK_BREAKPOINT - 1}px;`
    );
    if (!hasBrowserLayout(host)) {
      return;
    }
    await expect(canvas.getByRole("button", { name: "View" })).toBeVisible();
    const grid = canvas.getByRole("grid");
    await expect(grid).toBeVisible();
    await expect(grid).toHaveClass("min-w-0");
    await expect(canvas.getAllByRole("columnheader")).toHaveLength(1);
    await expect(canvas.getByRole("columnheader")).toHaveTextContent("Name");
    await expect(canvas.queryByText("Ada Lovelace")).toBeNull();
  },
};

export const MeasuredExpanded: Story = {
  args: { table: null, toolbar: null },
  render: () => (
    <MeasuredListSurfaceStory
      initialMode="expanded"
      initialWidth={CARD_FALLBACK_BREAKPOINT}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const host = canvas.getByTestId("grid-table-measured-width-host");
    await expect(host).toHaveStyle({ width: `${CARD_FALLBACK_BREAKPOINT}px` });
    if (!hasBrowserLayout(host)) {
      return;
    }
    await expect(canvas.getByRole("button", { name: "Options" })).toBeVisible();
    await expect(canvas.getByRole("grid")).toHaveClass("min-w-fit");
    await expect(canvas.getAllByRole("columnheader")).toHaveLength(2);
    await expect(canvas.getByText("Ada Lovelace")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "View" })).toBeNull();
  },
};

export const MeasuredFocusHandoff: Story = {
  args: { table: null, toolbar: null },
  render: () => (
    <MeasuredListSurfaceStory
      initialMode="compact"
      initialWidth={CARD_FALLBACK_BREAKPOINT - 1}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const host = canvas.getByTestId("grid-table-measured-width-host");
    await expect(host).toHaveStyle({
      width: `${CARD_FALLBACK_BREAKPOINT - 1}px`,
    });
    if (!hasBrowserLayout(host)) {
      return;
    }
    const trigger = canvas.getByRole("button", { name: "Alpha" });
    await userEvent.click(trigger);
    await expect(canvas.getAllByRole("columnheader")).toHaveLength(2);
    await expect(canvas.getByRole("grid")).toHaveClass("min-w-fit");
    await expect(trigger).toHaveFocus();
  },
};

export const SelectionRail: Story = {
  args: { table: null, toolbar: null },
  render: () => <SelectionRailStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const rail = canvas.getByRole("toolbar", {
      name: selectionSentence(SELECTED_COUNT),
    });
    await expect(
      canvas.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID).contains(rail)
    ).toBe(false);
    await expect(
      within(rail).getByRole("button", { name: BULK_REMOVE_TAG_ACTION_LABEL })
    ).toBeEnabled();
    await userEvent.click(
      within(rail).getByRole("button", { name: BULK_TAG_ACTION_LABEL })
    );
    await expect(
      within(rail).getByRole("button", { name: BULK_TAG_ACTION_LABEL })
    ).toBeDisabled();
  },
};

export const CompactSelectionRail: Story = {
  args: { table: null, toolbar: null },
  globals: { viewport: { value: "mobile1" } },
  render: () => (
    <div className="w-full max-w-sm">
      <SelectionRailStory table={<NarrowSelectionTable />} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const next = canvas.getByLabelText("Go to next page");
    const addTag = canvas.getByRole("button", { name: BULK_TAG_ACTION_LABEL });
    const removeTag = canvas.getByRole("button", {
      name: BULK_REMOVE_TAG_ACTION_LABEL,
    });
    await userEvent.click(next);
    await expect(
      within(canvas.getByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)).getByText(
        "2",
        { exact: true }
      )
    ).toHaveAttribute("aria-current", "page");
    await expect(addTag).toBeEnabled();
    const grid = canvas.getByRole("grid");
    await expect(grid).toHaveClass("min-w-0");
    await expect(canvas.getAllByRole("columnheader")).toHaveLength(1);
    await expect(removeTag).toBeEnabled();
  },
};

export const ComposedGrid: Story = {
  args: { table: null, toolbar: null },
  render: () => <PointerContractGridStory />,
  play: async ({ canvasElement }) => {
    const row = canvasElement.querySelector<HTMLElement>(
      '[data-grid-row-id="pointer-alpha"]'
    );
    const handle = row?.querySelector<HTMLElement>(
      "[data-grid-row-drag-handle]"
    );
    const band = Array.from(
      canvasElement.querySelectorAll<HTMLElement>('[role="rowgroup"]')
    ).find((candidate) => candidate.textContent?.includes("Done"));
    if (!(row && handle && band)) {
      throw new Error("composed grid did not render its drag path");
    }
    const dataTransfer = createPointerContractDataTransfer();
    fireEvent.pointerDown(handle, pointerContractEvent(1, 0, 0));
    fireEvent.pointerMove(handle, pointerContractEvent(1, 6, 0));
    fireEvent.dragStart(row, { dataTransfer });
    await expect(row).toHaveAttribute(
      "data-interaction-state",
      GridInteractionState.Dragging
    );
    fireEvent.dragOver(band, { dataTransfer });
    await expect(band).toHaveAttribute(
      "data-interaction-state",
      GridInteractionState.DragOver
    );
    fireEvent.drop(band, { dataTransfer });
    await expect(band).not.toHaveAttribute("data-interaction-state");
    await expect(
      canvasElement.querySelector('[data-testid="pointer-contract-moves"]')
    ).toHaveTextContent("1");
    fireEvent.dragEnd(row, { dataTransfer });
    await expect(row).not.toHaveAttribute("data-interaction-state");
  },
};

export const CanonicalArtifactListContract: Story = {
  args: { table: null, toolbar: null },
  render: () => <CanonicalArtifactListContractStory />,
  play: async ({ canvasElement }) => {
    const contract = canvasElement.querySelector(
      '[data-grid-interaction-contract="pointer-hover"]'
    );
    await expect(contract).not.toBeNull();
    await expect(contract?.querySelector("[data-grid-row]")).not.toBeNull();
  },
};

export const NativeDrag: Story = {
  args: { table: null, toolbar: null },
  render: () => <PointerContractGridStory />,
};

export const BulkActionMenu: StoryObj<BulkActionMenuArgs> = {
  args: {
    disabled: false,
    icon: "status",
    label: "Status",
    options: BULK_MENU_OPTIONS,
  },
  argTypes: BULK_MENU_ARG_TYPES,
  render: (args) => <BulkActionMenuDemo {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByRole("button", { name: "Status" });
    await userEvent.click(trigger);
    const items = await within(document.body).findAllByRole("menuitem");
    await expect(items.map((item) => item.textContent)).toEqual([
      "Backlog",
      "In progress",
      "Done",
    ]);
    await userEvent.click(items[1] as HTMLElement);
    await expect(canvas.getByLabelText("Chosen option")).toHaveTextContent(
      "in-progress"
    );
    trigger.focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(
      await within(document.body).findAllByRole("menuitem")
    ).toHaveLength(3);
  },
};

export const BulkActionMenuDisabled: StoryObj<BulkActionMenuArgs> = {
  args: {
    disabled: true,
    icon: "priority",
    label: "Priority",
    options: BULK_MENU_OPTIONS,
  },
  argTypes: BULK_MENU_ARG_TYPES,
  render: (args) => <BulkActionMenuDemo {...args} />,
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole("button", {
      name: "Priority",
    });
    await expect(trigger).toBeDisabled();
  },
};

/**
 * The row's context menu (ISS-14491): a right-click opens the clicked row's
 * own items, Delete last and destructive; a row that offers nothing keeps the
 * browser's menu. Both layouts, on the Layout control.
 */
export const RowContextMenu: StoryObj<RowContextMenuDemoArgs> = {
  args: { layout: "column" },
  argTypes: ROW_CONTEXT_MENU_ARG_TYPES,
  render: (args) => <RowContextMenuDemo {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const rowOf = (name: string) => {
      const row = canvas
        .getByText(name)
        .closest<HTMLElement>("[data-grid-row]");
      if (!row) {
        throw new Error(`Missing the ${name} row`);
      }
      return row;
    };
    await rightClickRow(rowOf("Alpha"));
    const items = await within(document.body).findAllByRole("menuitem");
    await expect(items.map((item) => item.textContent)).toEqual([
      "Open detail",
      "Copy link",
      "Move to Project",
      "Delete",
    ]);
    const deleteItem = within(document.body).getByRole("menuitem", {
      name: "Delete",
    });
    await expect(deleteItem).toHaveAttribute("data-variant", "destructive");
    await userEvent.click(deleteItem);
    await expect(
      canvas.getByTestId(ROW_MENU_DEMO_CHOSEN_TEST_ID)
    ).toHaveTextContent("Delete Alpha");
    await expect(fireEvent.contextMenu(rowOf("Charlie"))).toBe(true);
    await expect(within(document.body).queryByRole("menu")).toBeNull();
    await userEvent.click(rowOf("Alpha"));
    fireEvent.click(rowOf("Bravo"), { ctrlKey: true });
    await expect(rowOf("Bravo")).toHaveAttribute("aria-selected", "true");
    const body = within(canvasElement.ownerDocument.body);
    await rightClickRow(rowOf("Alpha"));
    await expect(
      await body.findByRole("menuitem", { name: "Copy links" })
    ).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("menu")).toBeNull());

    const touch = {
      clientX: 20,
      clientY: 20,
      pointerId: 7,
      pointerType: "touch",
    };
    fireEvent.pointerDown(rowOf("Delta"), touch);
    try {
      await expect(
        await body.findByRole("menuitem", { name: "Copy link" })
      ).toBeVisible();
      await expect(rowOf("Alpha")).toHaveAttribute("aria-selected", "true");
      await expect(rowOf("Bravo")).toHaveAttribute("aria-selected", "true");
    } finally {
      fireEvent.pointerUp(rowOf("Delta"), touch);
    }
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(body.queryByRole("menu")).toBeNull());
    await rightClickRow(rowOf("Delta"));
    await expect(
      await body.findByRole("menuitem", { name: "Copy link" })
    ).toBeVisible();
    await expect(rowOf("Alpha")).toHaveAttribute("aria-selected", "false");
    await expect(rowOf("Bravo")).toHaveAttribute("aria-selected", "false");
  },
};

export const ArtifactShellLayout: Story = {
  args: { table: null, toolbar: null },
  render: () => (
    <div className="flex h-[480px] flex-col">
      <GridTableListSurface
        beforeTable={<span className="sr-only">0 selected</span>}
        bulkActions={<div data-layout-band="bulk">Bulk actions</div>}
        bulkFlow={GridTableListSurfaceBulkFlow.Floating}
        bulkPlacement={GridTableListSurfaceBulkPlacement.AfterPagination}
        className="overflow-hidden max-md:pb-14"
        metrics={<div data-layout-band="summary">Summary cards</div>}
        metricsPlacement={GridTableListSurfaceMetricsPlacement.Scroller}
        pagination={<Band name="pagination">Rows per page</Band>}
        paginationChrome={GridTableListSurfaceBandChrome.Bare}
        rootChrome={GridTableListSurfaceRootChrome.Plain}
        scrollChrome={GridTableListSurfaceScrollChrome.Contained}
        table={<Rows />}
        tableScrollMarker={RESULTS_MARKER}
        tableScrollTestId={null}
        toolbar={<Band name="toolbar">Toolbar</Band>}
        toolbarChrome={GridTableListSurfaceBandChrome.Bare}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const scroller = canvasElement.querySelector(`[${RESULTS_MARKER}]`);
    await expect(scroller).not.toBeNull();
    await expect(
      scroller?.querySelector('[data-layout-band="summary"]')
    ).not.toBeNull();
    await expect(
      canvas.queryByTestId(GRID_TABLE_METRIC_BAND_TEST_ID)
    ).toBeNull();
    await expect(
      canvas.queryByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
    ).toBeNull();
    await expect(
      canvas.queryByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID)
    ).toBeNull();
    const order = [...rootOf(canvasElement).children].map(
      (child) => child.getAttribute("data-layout-band") ?? child.tagName
    );
    await expect(order.indexOf("pagination")).toBeLessThan(
      order.indexOf("bulk")
    );
  },
};

export const ProjectListLayout: Story = {
  args: { table: null, toolbar: null },
  render: () => (
    <div className="flex h-[480px] flex-col">
      <GridTableListSurface
        bulkActions={<div data-layout-band="bulk">Bulk actions</div>}
        bulkFlow={GridTableListSurfaceBulkFlow.Floating}
        bulkPlacement={GridTableListSurfaceBulkPlacement.BeforeTable}
        rootChrome={GridTableListSurfaceRootChrome.Plain}
        scrollChrome={GridTableListSurfaceScrollChrome.Plain}
        table={<Rows />}
        tableScrollTestId={null}
        toolbar={<Band name="toolbar">Toolbar</Band>}
        toolbarChrome={GridTableListSurfaceBandChrome.Bare}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const order = [...rootOf(canvasElement).children].map((child) =>
      child.getAttribute("data-layout-band")
    );
    await expect(order.slice(0, 2)).toEqual(["toolbar", "bulk"]);
    await expect(
      within(canvasElement).queryByTestId(GRID_TABLE_METRIC_BAND_TEST_ID)
    ).toBeNull();
  },
};

export const ContentsScroll: Story = {
  args: { table: null, toolbar: null },
  render: () => (
    <div className="flex h-[480px] flex-col">
      <GridTableListSurface
        rootChrome={GridTableListSurfaceRootChrome.Plain}
        scrollChrome={GridTableListSurfaceScrollChrome.Contents}
        table={<Rows />}
        tableScrollTestId={null}
        toolbar={<Band name="toolbar">Toolbar</Band>}
        toolbarChrome={GridTableListSurfaceBandChrome.Bare}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const rows = canvasElement.querySelector('[data-layout-band="rows"]');
    await expect(rows?.parentElement?.className).toBe("contents");
  },
};

export const LayoutOptions: Story = {
  args: {
    table: null,
    toolbar: null,
    rootChrome: GridTableListSurfaceRootChrome.Frame,
    toolbarChrome: GridTableListSurfaceBandChrome.Band,
    paginationChrome: GridTableListSurfaceBandChrome.Band,
    scrollChrome: GridTableListSurfaceScrollChrome.Overlay,
    metricsPlacement: GridTableListSurfaceMetricsPlacement.Band,
    bulkFlow: GridTableListSurfaceBulkFlow.CompactInFlow,
    bulkPlacement: GridTableListSurfaceBulkPlacement.BeforePagination,
  },
  argTypes: LAYOUT_ARG_TYPES,
  render: (args) => (
    <div className="flex h-[480px] flex-col">
      <GridTableListSurface
        bulkActions={<div data-layout-band="bulk">Bulk actions</div>}
        bulkFlow={args.bulkFlow}
        bulkPlacement={args.bulkPlacement}
        metrics={<div data-layout-band="summary">Summary cards</div>}
        metricsPlacement={args.metricsPlacement}
        pagination={<div data-layout-band="pagination">Rows per page</div>}
        paginationChrome={args.paginationChrome}
        rootChrome={args.rootChrome}
        scrollChrome={args.scrollChrome}
        table={<Rows />}
        toolbar={<div data-layout-band="toolbar">Toolbar</div>}
        toolbarChrome={args.toolbarChrome}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID)
    ).toBeVisible();
    await expect(
      canvas.getByTestId(GRID_TABLE_METRIC_BAND_TEST_ID)
    ).toBeVisible();
    await expect(
      canvas.getByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
    ).toBeVisible();
  },
};

export const VisibleScroll: Story = {
  args: { table: null, toolbar: null },
  render: () => (
    <GridTableListSurface
      rootChrome={GridTableListSurfaceRootChrome.Plain}
      scrollChrome={GridTableListSurfaceScrollChrome.Visible}
      table={<Rows />}
      tableScrollMarker={RESULTS_MARKER}
      tableScrollTestId={null}
      toolbar={<Band name="toolbar">Toolbar</Band>}
      toolbarChrome={GridTableListSurfaceBandChrome.Bare}
    />
  ),
  play: async ({ canvasElement }) => {
    const band = canvasElement.querySelector(`[${RESULTS_MARKER}]`);
    await expect(band).not.toBeNull();
    await expect(band?.className).not.toContain("overflow-auto");
  },
};

export const EmbeddedShellLayout: Story = {
  args: { table: null, toolbar: null },
  render: () => (
    <div className="flex h-[480px] flex-col">
      <GridTableListSurface
        className="overflow-visible"
        rootChrome={GridTableListSurfaceRootChrome.Plain}
        scrollChrome={GridTableListSurfaceScrollChrome.Visible}
        table={<Rows />}
        tableScrollTestId={null}
        toolbar={<Band name="toolbar">Toolbar</Band>}
        toolbarChrome={GridTableListSurfaceBandChrome.Bare}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    await expect(rootOf(canvasElement).className).toContain("overflow-visible");
    await expect(rootOf(canvasElement).className).not.toContain(
      "overflow-hidden"
    );
  },
};
