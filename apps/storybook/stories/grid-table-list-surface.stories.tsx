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
  GridTableMetricStrip,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import { GridTableToolbar } from "@repo/design-system/components/ui/grid-table-toolbar";
import { GridTableV2 } from "@repo/design-system/components/ui/grid-table-v2";
import { GridTableV2Card } from "@repo/design-system/components/ui/grid-table-v2-card";
import { Input } from "@repo/design-system/components/ui/input";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { TablePagination } from "@repo/design-system/components/ui/table-pagination-v2";
import { CARD_FALLBACK_BREAKPOINT } from "@repo/design-system/lib/column-order";
import type { Meta, StoryObj } from "@storybook/react";
import { AlertCircleIcon, InboxIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import {
  FrozenGridTableListSurface,
  FrozenGridTableV2,
} from "./support/frozen-grid-table-v2-bridges";

const meta = {
  title: "Primitives v1.0/Data Display/Tables/Grid Table List Surface",
  component: GridTableListSurface,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof GridTableListSurface>;

// No controls: each story fixes a complete band and row fixture, while callbacks and slots are parent-driven.

export default meta;

type Story = StoryObj<typeof meta>;

const TOOLBAR_LABEL = "Filter artifacts";
const METRIC_LABELS = ["Artifacts", "Token spend", "Creation cost"];
const ROW_LABELS = ["Alpha", "Bravo", "Charlie"];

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
    <MeasuredListSurfaceStory initialWidth={CARD_FALLBACK_BREAKPOINT - 1} />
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
    await expect(canvas.getByRole("button", { name: "View" })).toBeVisible();
    await expect(canvas.getByText("Ada Lovelace")).toBeVisible();
    await expect(canvas.queryByRole("grid")).toBeNull();
  },
};

export const MeasuredExpanded: Story = {
  args: { table: null, toolbar: null },
  render: () => (
    <MeasuredListSurfaceStory initialWidth={CARD_FALLBACK_BREAKPOINT} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const host = canvas.getByTestId("grid-table-measured-width-host");
    await expect(host).toHaveStyle({ width: `${CARD_FALLBACK_BREAKPOINT}px` });
    if (!hasBrowserLayout(host)) {
      return;
    }
    await expect(canvas.getByRole("button", { name: "Options" })).toBeVisible();
    await expect(canvas.getByRole("grid")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "View" })).toBeNull();
  },
};

export const MeasuredFocusHandoff: Story = {
  args: { table: null, toolbar: null },
  render: () => (
    <MeasuredListSurfaceStory initialWidth={CARD_FALLBACK_BREAKPOINT - 1} />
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
    await userEvent.click(canvas.getByRole("button", { name: "Alpha" }));
    await expect(host).toHaveStyle({ width: `${CARD_FALLBACK_BREAKPOINT}px` });
    await expect(canvas.getByRole("grid")).toBeVisible();
    await expect(canvas.getByRole("region", { name: "Rows" })).toHaveFocus();
  },
};

const LOADING_LABEL = "Loading artifacts";
const EMPTY_TITLE = "No artifacts yet";
const ERROR_TITLE = "Could not load artifacts";
const RETRY_LABEL = "Try again";

type SurfaceState = "loaded" | "loading" | "empty" | "error";

function ListSurfaceStory({
  metrics = <StoryMetrics />,
  pagination = <StoryPagination />,
  state = "loaded",
}: {
  metrics?: ReactNode;
  pagination?: ReactNode;
  state?: SurfaceState;
}) {
  const [surfaceState, setSurfaceState] = useState<SurfaceState>(state);
  const isLoaded = surfaceState === "loaded";

  return (
    <main className="flex h-screen flex-col bg-background">
      <GridTableListSurface
        className="flex-1 rounded-md border"
        metrics={metrics}
        pagination={isLoaded ? pagination : null}
        table={
          <StoryTable
            onRetry={() => setSurfaceState("loaded")}
            state={surfaceState}
          />
        }
        toolbar={<StoryToolbar />}
      />
    </main>
  );
}

function StoryToolbar() {
  const [query, setQuery] = useState("");

  return (
    <div className="flex items-center gap-2">
      <Input
        aria-label={TOOLBAR_LABEL}
        className="max-w-xs"
        onChange={(event) => setQuery(event.target.value)}
        type="search"
        value={query}
      />
    </div>
  );
}

function StoryMetrics() {
  return (
    <GridTableMetricStrip>
      {METRIC_LABELS.map((label) => (
        <MetricCard
          className={GRID_TABLE_METRIC_CARD_CLASS}
          key={label}
          label={label}
          value={null}
        />
      ))}
    </GridTableMetricStrip>
  );
}

function StoryPagination() {
  const [page, setPage] = useState(0);

  return <TablePagination onPageChange={setPage} page={page} totalPages={4} />;
}

function StoryTable({
  onRetry,
  state,
}: {
  onRetry: () => void;
  state: SurfaceState;
}) {
  if (state === "loading") {
    return (
      <output aria-label={LOADING_LABEL} className="flex flex-col gap-2 p-3">
        {ROW_LABELS.map((label) => (
          <Skeleton className="h-9 w-full" key={label} />
        ))}
      </output>
    );
  }

  if (state === "empty") {
    return (
      <EmptyState
        description="Artifacts created in this project will appear here."
        icon={InboxIcon}
        title={EMPTY_TITLE}
      />
    );
  }

  if (state === "error") {
    return (
      <div className="p-4">
        <Alert variant="error">
          <AlertCircleIcon />
          <AlertTitle>{ERROR_TITLE}</AlertTitle>
          <AlertDescription>
            <p>
              The request did not complete, so this list is not showing your
              artifacts.
            </p>
            <Button onClick={onRetry} size="sm" variant="outline">
              {RETRY_LABEL}
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="min-w-fit">
      {ROW_LABELS.map((label) => (
        <div className="flex border-b last:border-b-0" key={label}>
          <div className="flex h-9 w-64 shrink-0 items-center px-3 text-sm">
            {label}
          </div>
          {METRIC_LABELS.map((column) => (
            <div
              className="flex h-9 w-48 shrink-0 items-center border-l px-3 text-sm"
              key={column}
            >
              <GridEmptyValue />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function MeasuredListSurfaceStory({ initialWidth }: { initialWidth: number }) {
  const [contentWidth, setContentWidth] = useState(initialWidth);

  return (
    <div
      data-testid="grid-table-measured-width-host"
      style={{ width: contentWidth }}
    >
      <FrozenGridTableListSurface
        table={(mode) => (
          <FrozenGridTableV2
            cardRender={(row: (typeof MEASURED_ROWS)[number]) => (
              <GridTableV2Card
                fields={[{ key: "owner", label: "Owner", value: row.owner }]}
                header={
                  <button
                    onClick={() =>
                      setContentWidth(
                        mode === "compact"
                          ? CARD_FALLBACK_BREAKPOINT
                          : CARD_FALLBACK_BREAKPOINT - 1
                      )
                    }
                    type="button"
                  >
                    {row.name}
                  </button>
                }
              />
            )}
            columns={[{ id: "owner", label: "Owner" }]}
            getRowId={(row) => row.id}
            gridTemplateColumns="minmax(12rem,1fr) minmax(8rem,1fr)"
            items={MEASURED_ROWS}
            leadingLabel="Name"
            mode={mode}
            renderCell={(_columnId, row) => row.owner}
            renderLead={(row) => (
              <button
                onClick={() =>
                  setContentWidth(
                    mode === "compact"
                      ? CARD_FALLBACK_BREAKPOINT
                      : CARD_FALLBACK_BREAKPOINT - 1
                  )
                }
                type="button"
              >
                {row.name}
              </button>
            )}
          />
        )}
        tableScrollAttributes={{
          "aria-label": "Rows",
          role: "region",
          tabIndex: 0,
        }}
        toolbar={(mode) => (
          <GridTableToolbar
            compact={<Button variant="outline">View</Button>}
            expanded={<Button variant="outline">Options</Button>}
            mode={mode}
          />
        )}
      />
    </div>
  );
}

const MEASURED_ROWS = [{ id: "alpha", name: "Alpha", owner: "Ada Lovelace" }];

function hasBrowserLayout(host: HTMLElement): boolean {
  return host.getBoundingClientRect().width > 0;
}
