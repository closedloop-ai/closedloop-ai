"use client";


import { cn } from "@closedloop-ai/design-system/lib/utils";
import { useMediaQuery } from "@closedloop-ai/design-system/hooks/use-media-query";
import { GRID_TABLE_V2_NARROW_VIEWPORT_QUERY } from "@closedloop-ai/design-system/lib/grid-table-v2-responsive";
import { TableBulkActionBarInFlowContext } from "@closedloop-ai/design-system/lib/table-bulk-action-bar-layout";
import {
  type FocusEvent,
  type HTMLAttributes,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";

export function GridTableListSurface({
  appendContent,
  beforeTable,
  bulkActions,
  bulkFlow = GridTableListSurfaceBulkFlow.CompactInFlow,
  bulkPlacement = GridTableListSurfaceBulkPlacement.BeforePagination,
  className,
  metrics,
  metricsPlacement = GridTableListSurfaceMetricsPlacement.Band,
  mode: modeOverride,
  pagination,
  paginationChrome = GridTableListSurfaceBandChrome.Band,
  rootChrome = GridTableListSurfaceRootChrome.Frame,
  scrollChrome = GridTableListSurfaceScrollChrome.Overlay,
  table,
  tableScrollAttributes,
  tableScrollMarker,
  tableScrollRef,
  tableScrollTestId = GRID_TABLE_SCROLL_BAND_TEST_ID,
  toolbar,
  toolbarChrome = GridTableListSurfaceBandChrome.Band,
  trailing,
}: GridTableListSurfaceLayoutOptions & {
  appendContent?: ReactNode;
  bulkActions?: ReactNode;
  className?: string;
  metrics?: ReactNode;
  mode?: GridTableListSurfaceMode;
  pagination?: ReactNode;
  table: GridTableListSurfaceSlot;
  tableScrollAttributes?: Pick<
    HTMLAttributes<HTMLDivElement>,
    "aria-label" | "role" | "tabIndex"
  >;
  tableScrollRef?: (node: HTMLElement | null) => void;
  tableScrollTestId?: string | null;
  toolbar: GridTableListSurfaceSlot;
}) {
  const isNarrowViewport = useMediaQuery(
    GRID_TABLE_V2_NARROW_VIEWPORT_QUERY
  );
  const mode: GridTableListSurfaceMode =
    modeOverride ?? (isNarrowViewport ? "compact" : "expanded");
  const toolbarContent = useMemo(
    () => renderSurfaceSlot(toolbar, mode),
    [toolbar, mode]
  );
  const tableContent = useMemo(
    () => renderSurfaceSlot(table, mode),
    [table, mode]
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const setScrollNode = useCallback(
    (node: HTMLDivElement | null) => {
      scrollRef.current = node;
      tableScrollRef?.(node);
    },
    [tableScrollRef]
  );
  const previouslyFocusedTable = useRef(false);
  const tableFocusGeneration = useRef(0);
  const previousMode = useRef(mode);

  const frameRoot = rootChrome === GridTableListSurfaceRootChrome.Frame;
  useLayoutEffect(() => {
    if (
      frameRoot &&
      previousMode.current !== mode &&
      previouslyFocusedTable.current
    ) {
      const active = globalThis.document.activeElement;
      if (active === globalThis.document.body) {
        const destination =
          tableScrollAttributes?.tabIndex === undefined
            ? rootRef.current
            : scrollRef.current;
        destination?.focus();
        if (destination === rootRef.current) {
          previouslyFocusedTable.current = false;
        }
      }
    }
    previousMode.current = mode;
  }, [frameRoot, mode, tableScrollAttributes?.tabIndex]);

  const onTableBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    if (event.relatedTarget) {
      previouslyFocusedTable.current = false;
      return;
    }
    const generation = tableFocusGeneration.current;
    globalThis.queueMicrotask(() => {
      if (tableFocusGeneration.current === generation) {
        previouslyFocusedTable.current = false;
      }
    });
  };

  const metricsInScroller =
    metricsPlacement === GridTableListSurfaceMetricsPlacement.Scroller;
  const bulk = (
    <TableBulkActionBarInFlowContext.Provider
      value={
        bulkFlow === GridTableListSurfaceBulkFlow.CompactInFlow &&
        mode === "compact"
      }
    >
      {bulkActions}
    </TableBulkActionBarInFlowContext.Provider>
  );
  let paginationBand: ReactNode = null;
  if (pagination && paginationChrome === GridTableListSurfaceBandChrome.Bare) {
    paginationBand = pagination;
  } else if (pagination) {
    paginationBand = (
      <div
        className="flex min-w-0 justify-end border-t px-4 py-3"
        data-testid={GRID_TABLE_PAGINATION_BAND_TEST_ID}
      >
        {pagination}
      </div>
    );
  }

  return (
    <div
      className={cn(ROOT_CHROME_CLASS[rootChrome], className)}
      ref={rootRef}
      tabIndex={frameRoot ? -1 : undefined}
    >
      {toolbarChrome === GridTableListSurfaceBandChrome.Bare ? (
        toolbarContent
      ) : (
        <div className="min-w-0 border-b px-4 py-3">{toolbarContent}</div>
      )}
      {bulkPlacement === GridTableListSurfaceBulkPlacement.BeforeTable
        ? bulk
        : null}
      {beforeTable}
      {metrics && !metricsInScroller ? (
        <div
          className="min-w-0 overflow-hidden px-4 pt-4 pb-3 [contain:paint]"
          data-testid={GRID_TABLE_METRIC_BAND_TEST_ID}
        >
          {metrics}
        </div>
      ) : null}
      <div
        {...tableScrollAttributes}
        {...(tableScrollMarker ? { [tableScrollMarker]: "" } : undefined)}
        className={SCROLL_CHROME_CLASS[scrollChrome]}
        data-testid={tableScrollTestId ?? undefined}
        onBlurCapture={onTableBlur}
        onFocusCapture={() => {
          tableFocusGeneration.current += 1;
          previouslyFocusedTable.current = true;
        }}
        ref={setScrollNode}
      >
        {metrics && metricsInScroller ? metrics : null}
        {tableContent}
        {appendContent ? <div className="w-full">{appendContent}</div> : null}
      </div>
      {bulkPlacement === GridTableListSurfaceBulkPlacement.BeforePagination
        ? bulk
        : null}
      {paginationBand}
      {bulkPlacement === GridTableListSurfaceBulkPlacement.AfterPagination
        ? bulk
        : null}
      {trailing}
    </div>
  );
}

export type GridTableListSurfaceMode = "compact" | "expanded";

export type GridTableListSurfaceSlot =
  | ReactNode
  | ((mode: GridTableListSurfaceMode) => ReactNode);

function renderSurfaceSlot(
  slot: GridTableListSurfaceSlot,
  mode: GridTableListSurfaceMode
): ReactNode {
  return typeof slot === "function" ? slot(mode) : slot;
}

export function GridTableMetricStrip({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:snap-none",
        className
      )}
      tabIndex={0}
    >
      {children}
    </div>
  );
}

export const GRID_TABLE_METRIC_CARD_CLASS =
  "shrink-0 basis-[calc(100%_-_2.5rem)] snap-start md:min-w-44 md:flex-1 md:basis-auto";

export const GRID_TABLE_METRIC_BAND_TEST_ID = "grid-table-metric-band";

export const GRID_TABLE_SCROLL_BAND_TEST_ID = "grid-table-scroll-band";

export const GRID_TABLE_PAGINATION_BAND_TEST_ID = "grid-table-pagination-band";

export type GridTableListSurfaceLayoutOptions = {
  beforeTable?: ReactNode;
  bulkFlow?: GridTableListSurfaceBulkFlow;
  bulkPlacement?: GridTableListSurfaceBulkPlacement;
  metricsPlacement?: GridTableListSurfaceMetricsPlacement;
  paginationChrome?: GridTableListSurfaceBandChrome;
  rootChrome?: GridTableListSurfaceRootChrome;
  scrollChrome?: GridTableListSurfaceScrollChrome;
  tableScrollMarker?: `data-${string}`;
  toolbarChrome?: GridTableListSurfaceBandChrome;
  trailing?: ReactNode;
};

export const GridTableListSurfaceMetricsPlacement = {
  Band: "band",
  Scroller: "scroller",
} as const;
export type GridTableListSurfaceMetricsPlacement =
  (typeof GridTableListSurfaceMetricsPlacement)[keyof typeof GridTableListSurfaceMetricsPlacement];

export const GridTableListSurfaceBandChrome = {
  Band: "band",
  Bare: "bare",
} as const;
export type GridTableListSurfaceBandChrome =
  (typeof GridTableListSurfaceBandChrome)[keyof typeof GridTableListSurfaceBandChrome];

export const GridTableListSurfaceBulkPlacement = {
  BeforeTable: "before-table",
  BeforePagination: "before-pagination",
  AfterPagination: "after-pagination",
} as const;
export type GridTableListSurfaceBulkPlacement =
  (typeof GridTableListSurfaceBulkPlacement)[keyof typeof GridTableListSurfaceBulkPlacement];

export const GridTableListSurfaceBulkFlow = {
  CompactInFlow: "compact-in-flow",
  Floating: "floating",
} as const;
export type GridTableListSurfaceBulkFlow =
  (typeof GridTableListSurfaceBulkFlow)[keyof typeof GridTableListSurfaceBulkFlow];

export const GridTableListSurfaceRootChrome = {
  Frame: "frame",
  Plain: "plain",
} as const;
export type GridTableListSurfaceRootChrome =
  (typeof GridTableListSurfaceRootChrome)[keyof typeof GridTableListSurfaceRootChrome];

export const GridTableListSurfaceScrollChrome = {
  Overlay: "overlay",
  Contained: "contained",
  ContainedFill: "contained-fill",
  Visible: "visible",
  Plain: "plain",
  Contents: "contents",
} as const;
export type GridTableListSurfaceScrollChrome =
  (typeof GridTableListSurfaceScrollChrome)[keyof typeof GridTableListSurfaceScrollChrome];

const ROOT_CHROME_CLASS: Readonly<
  Record<GridTableListSurfaceRootChrome, string>
> = {
  [GridTableListSurfaceRootChrome.Frame]: "flex min-h-0 min-w-0 flex-col",
  [GridTableListSurfaceRootChrome.Plain]: "flex min-h-0 flex-1 flex-col",
};

const SCROLL_CHROME_CLASS: Readonly<
  Record<GridTableListSurfaceScrollChrome, string>
> = {
  [GridTableListSurfaceScrollChrome.Overlay]:
    "scrollbar-overlay min-h-0 min-w-0 flex-1 overflow-auto [contain:paint]",
  [GridTableListSurfaceScrollChrome.Contained]:
    "min-h-0 flex-1 overflow-auto [contain:paint]",
  [GridTableListSurfaceScrollChrome.ContainedFill]:
    "flex min-h-0 flex-1 flex-col overflow-auto [contain:paint]",
  [GridTableListSurfaceScrollChrome.Visible]: "min-h-0 flex-1 overflow-visible",
  [GridTableListSurfaceScrollChrome.Plain]: "min-h-0 flex-1 overflow-auto",
  [GridTableListSurfaceScrollChrome.Contents]: "contents",
};
