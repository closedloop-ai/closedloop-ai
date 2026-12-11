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
  GRID_TABLE_METRIC_CARD_CLASS,
  GridTableListSurface,
  GridTableMetricStrip,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import { GridTableToolbar } from "@repo/design-system/components/ui/grid-table-toolbar";
import { GridTableV2 } from "@repo/design-system/components/ui/grid-table-v2";
import { Input } from "@repo/design-system/components/ui/input";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  TableBulkActionBar,
  TableBulkActionButton,
} from "@repo/design-system/components/ui/table-bulk-action-bar";
import { TablePagination } from "@repo/design-system/components/ui/table-pagination-v2";
import { AlertCircleIcon, InboxIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { fireEvent } from "storybook/test";

export const TOOLBAR_LABEL = "Filter artifacts";

export const METRIC_LABELS = ["Artifacts", "Token spend", "Creation cost"];

export const ROW_LABELS = ["Alpha", "Bravo", "Charlie"];

export const SELECTED_COUNT = 2;

export const LOADING_LABEL = "Loading artifacts";

export const EMPTY_TITLE = "No artifacts yet";

export const ERROR_TITLE = "Could not load artifacts";

export const RETRY_LABEL = "Try again";

/** Exercise the production near-end event in both Chromium and the jsdom sweep. */
export function scrollStoryResultsToEnd(scroller: HTMLElement) {
  if (!hasBrowserLayout(scroller)) {
    Object.defineProperties(scroller, {
      clientHeight: { configurable: true, value: 600 },
      scrollHeight: { configurable: true, value: 1600 },
    });
  }
  scroller.scrollTop = scroller.scrollHeight;
  fireEvent.scroll(scroller);
}

export type SurfaceState =
  | "loaded"
  | "loading"
  | "appending"
  | "empty"
  | "error";

export function ListSurfaceStory({
  bulkActions,
  metrics = <StoryMetrics />,
  pagination = <StoryPagination />,
  state = "loaded",
  table,
}: {
  bulkActions?: ReactNode;
  metrics?: ReactNode;
  pagination?: ReactNode;
  state?: SurfaceState;
  table?: ReactNode;
}) {
  const [surfaceState, setSurfaceState] = useState<SurfaceState>(state);
  const isLoaded = surfaceState === "loaded";

  return (
    <main className="flex h-screen flex-col bg-background">
      <GridTableListSurface
        appendContent={
          surfaceState === "appending" ? (
            <PagedListLoading
              columnIds={STORY_TABLE_COLUMN_IDS}
              gridTemplateColumns={STORY_TABLE_TRACKS}
              label={LOADING_LABEL}
            />
          ) : undefined
        }
        bulkActions={bulkActions}
        className="flex-1 rounded-md border"
        metrics={metrics}
        pagination={isLoaded ? pagination : null}
        table={
          table ?? (
            <StoryTable
              onRetry={() => setSurfaceState("loaded")}
              state={surfaceState}
            />
          )
        }
        toolbar={<StoryToolbar />}
      />
    </main>
  );
}

export function SelectionRailStory({ table }: { table?: ReactNode }) {
  const [pending, setPending] = useState(false);
  return (
    <ListSurfaceStory
      bulkActions={
        <TableBulkActionBar
          actionLabel={selectionSentence(SELECTED_COUNT)}
          actions={
            <>
              <TableBulkActionButton
                disabled={pending}
                label={BULK_TAG_ACTION_LABEL}
                onClick={() => setPending(true)}
              >
                <TagPlusIcon />
              </TableBulkActionButton>
              <TableBulkActionButton
                disabled={pending}
                label={BULK_REMOVE_TAG_ACTION_LABEL}
                onClick={() => setPending(true)}
              >
                <TagXIcon />
              </TableBulkActionButton>
            </>
          }
        />
      }
      table={table}
    />
  );
}

export function NarrowSelectionTable() {
  return (
    <GridTableV2
      columns={[]}
      getRowId={(row) => row.id}
      gridTemplateColumns="minmax(12rem,1fr)"
      isRowSelected={() => true}
      items={MEASURED_ROWS}
      leadingLabel="Artifact"
      mode="compact"
      renderCell={() => null}
      renderLead={(row) => row.name}
    />
  );
}

export function StoryToolbar() {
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

export function StoryMetrics() {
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

export function StoryPagination() {
  const [page, setPage] = useState(0);

  return <TablePagination onPageChange={setPage} page={page} totalPages={4} />;
}

export function StoryTable({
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
        <div
          className="grid h-11 border-b last:border-b-0"
          data-story-table-row=""
          key={label}
          style={{ gridTemplateColumns: STORY_TABLE_TRACKS }}
        >
          <div className="flex h-11 min-w-0 items-center px-3 text-sm">
            {label}
          </div>
          {METRIC_LABELS.map((column) => (
            <div
              className="flex h-11 min-w-0 items-center border-l px-3 text-sm"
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

const OWNER_COLUMNS = [{ id: "owner", label: "Owner" }];

export function MeasuredListSurfaceStory({
  initialMode,
  initialWidth,
  keepOwnerColumn = false,
}: {
  initialMode: "compact" | "expanded";
  initialWidth: number;
  keepOwnerColumn?: boolean;
}) {
  const [mode, setMode] = useState(initialMode);

  return (
    <div
      className="max-w-full"
      data-testid="grid-table-measured-width-host"
      style={{ width: initialWidth }}
    >
      <GridTableListSurface
        mode={mode}
        table={(mode) => (
          <GridTableV2
            columns={
              mode === "compact" && !keepOwnerColumn ? [] : OWNER_COLUMNS
            }
            getRowId={(row) => row.id}
            gridTemplateColumns={
              mode === "compact" && !keepOwnerColumn
                ? "minmax(12rem,1fr)"
                : "minmax(12rem,1fr) minmax(8rem,1fr)"
            }
            items={MEASURED_ROWS}
            leadingLabel="Name"
            mode={mode}
            renderCell={(_columnId, row) => row.owner}
            renderLead={(row) => (
              <Button
                className="justify-start self-start"
                onClick={() =>
                  setMode((current) =>
                    current === "compact" ? "expanded" : "compact"
                  )
                }
                type="button"
                variant="ghost"
              >
                {row.name}
              </Button>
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

export const MEASURED_ROWS = [
  { id: "alpha", name: "Alpha", owner: "Ada Lovelace" },
];

export function hasBrowserLayout(host: HTMLElement): boolean {
  return host.getBoundingClientRect().width > 0;
}

export function CanonicalArtifactListContractStory() {
  const [openedArtifactId, setOpenedArtifactId] = useState<string | null>(null);
  return (
    <main>
      <output className="sr-only" data-testid="opened-artifact-id">
        {openedArtifactId}
      </output>
      <GridInteractionArtifactListSurface
        artifacts={genericArtifacts.slice(0, 3)}
        onOpenArtifact={(artifact) => setOpenedArtifactId(artifact.id)}
        showDateRangeControl={false}
        showSummaryCards={false}
      />
    </main>
  );
}

export const STORY_TABLE_TRACKS = "16rem repeat(3, 12rem)";

export const STORY_TABLE_COLUMN_IDS = [
  "identity",
  "artifacts",
  "token-spend",
  "creation-cost",
];

export const RESULTS_MARKER = "data-layout-story-results";

export function Band({ children, name }: { children: string; name: string }) {
  return (
    <div className="border-b px-4 py-3 text-sm" data-layout-band={name}>
      {children}
    </div>
  );
}

export function Rows() {
  return (
    <ul className="divide-y text-sm" data-layout-band="rows">
      {["Alpha", "Bravo", "Charlie"].map((name) => (
        <li className="px-4 py-3" key={name}>
          {name}
        </li>
      ))}
    </ul>
  );
}

export function rootOf(canvasElement: HTMLElement): HTMLElement {
  const root = canvasElement.querySelector<HTMLElement>(
    '[data-layout-band="toolbar"]'
  )?.parentElement;
  if (!root) {
    throw new Error("the surface root did not render");
  }
  return root;
}

export const LAYOUT_ARG_TYPES = {
  rootChrome: {
    control: "inline-radio",
    options: ["frame", "plain"],
  },
  toolbarChrome: { control: "inline-radio", options: ["band", "bare"] },
  paginationChrome: { control: "inline-radio", options: ["band", "bare"] },
  scrollChrome: {
    control: "select",
    options: ["overlay", "contained", "visible", "plain", "contents"],
  },
  metricsPlacement: { control: "inline-radio", options: ["band", "scroller"] },
  bulkFlow: {
    control: "inline-radio",
    options: ["compact-in-flow", "floating"],
  },
  bulkPlacement: {
    control: "inline-radio",
    options: ["before-table", "before-pagination", "after-pagination"],
  },
} as const;
