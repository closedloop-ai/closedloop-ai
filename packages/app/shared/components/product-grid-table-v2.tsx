"use client";

import {
  type PagedListGroupedContinuation,
  usePagedListSurface,
} from "@repo/app/shared/hooks/use-paged-list-surface";
import {
  type RetainedListPaginationInput,
  retainedListPaginationPresentation,
  useRetainedListPagination,
} from "@repo/app/shared/hooks/use-retained-list-pagination";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import {
  GridInteractionContract,
  useGridInteractionContractEnabled,
} from "@repo/design-system/components/ui/grid-interaction-contract";
import { GridTableListSurface } from "@repo/design-system/components/ui/grid-table-list-surface";
import { GridTableV2 } from "@repo/design-system/components/ui/grid-table-v2";
import {
  GridTableV2LeadingRail,
  type GridTableV2LeadingRailHandle,
} from "@repo/design-system/components/ui/grid-table-v2-leading-rail";
import { TableFavoriteCell } from "@repo/design-system/components/ui/table-cell-primitives";
import { useContainerWidth } from "@repo/design-system/hooks/use-container-width";
import {
  useMediaQuery,
  useViewportWidth,
} from "@repo/design-system/hooks/use-media-query";
import { splitGridTracks } from "@repo/design-system/lib/column-fold";
import { CARD_FALLBACK_BREAKPOINT } from "@repo/design-system/lib/column-order";
import { GridInteractionState } from "@repo/design-system/lib/grid-interaction-contract";
import { GRID_TABLE_V2_FAVORITE_TRACK } from "@repo/design-system/lib/grid-table-v2-constants";
import {
  GRID_TABLE_V2_NARROW_VIEWPORT_QUERY,
  gridTableV2NarrowDataColumnCount,
  isGridTableV2NarrowMode,
} from "@repo/design-system/lib/grid-table-v2-responsive";
import type { GridTableV2Props } from "@repo/design-system/lib/grid-table-v2-types";
import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useState,
} from "react";
import { PRODUCT_GRID_FAVORITE_COLUMN_LABEL } from "../lib/product-grid-favorites";
import { ListRowDragHandle } from "./list-row-drag-handle";
import { pagedListAppendsEndLoading } from "./paged-list-group-loading";
import {
  PagedListLoading,
  PagedListLoadingCompactProvider,
} from "./paged-list-loading";
import {
  type ProductGridTableV2CardCompatibility,
  ProductGridTableV2CardCompatibilityBody,
} from "./product-grid-table-v2-card-compatibility";

export type ProductGridFavoriteController<T> = {
  favoriteIds: ReadonlySet<string>;
  getArtifactId: (item: T) => string | undefined;
  getItemLabel: (item: T) => string;
  isUnavailable?: boolean;
  onChange: (item: T, favorited: boolean) => void;

  pendingIds?: ReadonlySet<string>;
};

export type ProductGridTableV2Props<T> = Omit<
  GridTableV2Props<T>,
  "preserveMeasuredContainer"
> & {
  /** Cards for hosts that explicitly opt into them. */
  cardCompatibility?: ProductGridTableV2CardCompatibility<T>;
  favorite?: ProductGridFavoriteController<T>;

  rowHandle?: GridTableV2LeadingRailHandle<T>;
  interactionState?: GridInteractionState;

  rowDrag?: ProductGridRowDrag<T>;

  trailingWidthContext?: boolean;
};

export type ProductGridTableV2SelectionProps<T> = Pick<
  ProductGridTableV2Props<T>,
  | "enableRowRangeDrag"
  | "isRowSelected"
  | "onRowClick"
  | "onRenderedItemsChange"
  | "onRowKeyboardNavigate"
  | "onRowRangeDrag"
  | "onRowSelectionToggle"
  | "onSelectAllRows"
>;

/**
 * The product boundary for the shared grid: explicit or viewport-resolved
 * narrow projection, and the captured-main card body only for a host that
 * opts into it with `cardCompatibility.alwaysActive`.
 */
export function ProductGridTableV2<T>({
  cardCompatibility,
  collapsePinnedLead,
  favorite,
  interactionState,
  rowHandle: hostHandle,
  rowDrag,
  trailingWidthContext,
  ...hostProps
}: ProductGridTableV2Props<T>) {
  const props = withRowDragGestures(hostProps, rowDrag);
  const { gripRail, rail } = leadingRails(favorite, hostHandle, rowDrag);
  const viewportWidth = useViewportWidth();
  const isNarrowViewport = useMediaQuery(GRID_TABLE_V2_NARROW_VIEWPORT_QUERY);
  const { ref, width } = useContainerWidth<HTMLDivElement>();
  const gridProps: GridTableV2Props<T> = {
    ...props,
    gridTemplateColumns: leadingTrackTemplate(
      props.gridTemplateColumns,
      favorite !== undefined || rowDrag !== undefined || rail !== undefined
    ),
    leadingUtilityLabel: favorite
      ? PRODUCT_GRID_FAVORITE_COLUMN_LABEL
      : props.leadingUtilityLabel,
    renderLeadingUtility: leadingUtilityRenderer({
      favorite,
      gripRail,
      props,
      rail,
    }),
    renderLeadingUtilityInWide:
      Boolean(favorite || rail || gripRail) || props.renderLeadingUtilityInWide,
  };
  if (cardCompatibility?.alwaysActive !== true) {
    let mode = props.mode;
    if (
      (mode === undefined || mode === "auto") &&
      viewportWidth !== null &&
      viewportWidth < CARD_FALLBACK_BREAKPOINT
    ) {
      mode = "compact";
    }
    return (
      <ProductGridInteractionContract state={interactionState}>
        <PagedListLoadingCompactProvider
          value={isGridTableV2NarrowMode(
            mode ?? "auto",
            isNarrowViewport,
            gridTableV2NarrowDataColumnCount(props.columns)
          )}
        >
          <GridTableV2<T>
            {...gridProps}
            collapsePinnedLead={collapsePinnedLead}
            mode={mode}
            preserveMeasuredContainer={
              props.mode === undefined || props.mode === "auto"
            }
          />
        </PagedListLoadingCompactProvider>
      </ProductGridInteractionContract>
    );
  }
  const showCards =
    props.mode === "compact" ||
    (props.mode !== "expanded" && width < CARD_FALLBACK_BREAKPOINT);
  const wideGrid = <GridTableV2<T> {...gridProps} mode="expanded" />;
  let wideContent = wideGrid;
  if (trailingWidthContext) {
    wideContent = <div className="min-w-fit">{wideGrid}</div>;
  }
  return (
    <ProductGridInteractionContract state={interactionState}>
      <div className="w-full" ref={ref}>
        {showCards ? (
          <PagedListLoadingCompactProvider value={true}>
            <ProductGridTableV2CardCompatibilityBody
              compatibility={cardCompatibility}
              props={props}
              renderFavorite={
                favorite
                  ? (item) =>
                      renderProductGridFavoriteCell(favorite, item, true)
                  : undefined
              }
            />
            {props.trailingContent}
          </PagedListLoadingCompactProvider>
        ) : (
          wideContent
        )}
      </div>
    </ProductGridInteractionContract>
  );
}

export function ProductGridTableListSurface(
  props: ComponentProps<typeof GridTableListSurface> & {
    pagedSource?: PagedListSource<unknown>;

    groupedContinuation?: PagedListGroupedContinuation;

    retainedPagination?: RetainedPaginationSlot;

    pagedFallback?: PagedListFallback;

    appendLoadingOwner?: AppendLoadingOwner;
  }
) {
  const isNarrowViewport = useMediaQuery(GRID_TABLE_V2_NARROW_VIEWPORT_QUERY);
  const [scrollContainer, setScrollContainer] = useState<HTMLElement | null>(
    null
  );
  usePagedListSurface({
    source: props.pagedSource,
    scrollContainer,
    grouped: props.groupedContinuation,
    fallbackRestoreKey: props.pagedFallback?.restoreKey,
    fallbackNearEnd: props.pagedFallback?.onNearEnd,
    fallbackCellNearEnd: props.pagedFallback?.onCellNearEnd,
    fallbackRowCount: props.pagedFallback?.rowCount,
  });
  const retained = useRetainedListPagination(props.retainedPagination);
  const tableScrollRef = useCallback(
    (node: HTMLElement | null) => {
      setScrollContainer(node);
      props.tableScrollRef?.(node);
    },
    [props.tableScrollRef]
  );
  const mode = props.mode ?? (isNarrowViewport ? "compact" : "expanded");
  const {
    appendLoadingOwner = AppendLoadingOwner.Surface,
    groupedContinuation: _groupedContinuation,
    pagedFallback: _pagedFallback,
    pagedSource,
    retainedPagination,
    ...surfaceProps
  } = props;
  let pagination = surfaceProps.pagination;
  if (retainedPagination && retained) {
    const display = retainedListPaginationPresentation({
      hasRetainedTotal: retained.hasRetainedTotal,
      isPending: retainedPagination.isPending,
      isPlaceholderPage: retainedPagination.isPlaceholderPage,
      showPagination: retainedPagination.showPagination,
    });
    pagination = retainedPagination.render({
      isPlaceholderPage: display.isPlaceholderPage,
      showPagination: display.showPagination,
      total: retained.total,
      totalPages: retained.totalPages,
    });
  }
  const appendContent =
    appendLoadingOwner === AppendLoadingOwner.Surface &&
    pagedListAppendsEndLoading(pagedSource) ? (
      <PagedListLoadingCompactProvider value={mode === "compact"}>
        <PagedListLoading
          columnIds={pagedSource.columnIds}
          gridTemplateColumns={pagedSource.gridTemplateColumns}
          label={pagedSource.loadingLabel}
        />
      </PagedListLoadingCompactProvider>
    ) : (
      surfaceProps.appendContent
    );
  return (
    <GridTableListSurface
      {...surfaceProps}
      appendContent={appendContent}
      mode={mode}
      pagination={pagination}
      tableScrollRef={tableScrollRef}
    />
  );
}

export type PagedListFallback = {
  readonly restoreKey?: string | null;
  readonly onNearEnd?: () => void;
  readonly onCellNearEnd?: (cellId: string) => void;
  readonly rowCount?: number;
};

export const AppendLoadingOwner = {
  Surface: "surface",

  Host: "host",
} as const;
export type AppendLoadingOwner =
  (typeof AppendLoadingOwner)[keyof typeof AppendLoadingOwner];

export type RetainedPaginationSlot = RetainedListPaginationInput & {
  render: (presentation: {
    isPlaceholderPage: boolean;
    showPagination: boolean;
    total: number;
    totalPages: number;
  }) => ReactNode;
};

export function ProductGridInteractionContract({
  children,
  state,
}: {
  children: ReactNode;
  state?: GridInteractionState;
}) {
  const hasAncestorContract = useGridInteractionContractEnabled();
  if (hasAncestorContract) {
    return state === undefined ? (
      children
    ) : (
      <div
        aria-busy={state === GridInteractionState.Loading ? true : undefined}
        className="contents"
        data-interaction-state={state}
      >
        {children}
      </div>
    );
  }
  return (
    <GridInteractionContract state={state}>{children}</GridInteractionContract>
  );
}

function renderProductGridFavoriteCell<T>(
  favorite: ProductGridFavoriteController<T>,
  item: T,
  isNarrowList = false
): ReactNode {
  const artifactId = favorite.getArtifactId(item);
  if (!artifactId || favorite.isUnavailable) {
    return;
  }
  const control = (
    <TableFavoriteCell
      disabled={favorite.pendingIds?.has(artifactId)}
      favorited={favorite.favoriteIds.has(artifactId)}
      itemLabel={favorite.getItemLabel(item)}
      onFavoriteChange={(favorited) => favorite.onChange(item, favorited)}
    />
  );
  return isNarrowList ? (
    <div className="h-11 w-9 shrink-0">{control}</div>
  ) : (
    control
  );
}

function withFavoriteTrack(gridTemplateColumns: string): string {
  return splitGridTracks(gridTemplateColumns)[0] ===
    GRID_TABLE_V2_FAVORITE_TRACK
    ? gridTemplateColumns
    : `${GRID_TABLE_V2_FAVORITE_TRACK} ${gridTemplateColumns}`;
}

export type ProductGridRowDrag<T> = {
  canDragRow: (item: T) => boolean;

  getRowLabel: (item: T) => string;

  previewCount?: (item: T) => number;

  renderHandle?: (item: T) => ReactNode;

  handleTabStop?: boolean;

  gripOnly?: boolean;
};

function withRowDragGestures<T>(
  props: Omit<
    ProductGridTableV2Props<T>,
    | "cardCompatibility"
    | "favorite"
    | "interactionState"
    | "rowDrag"
    | "rowHandle"
    | "trailingWidthContext"
  >,
  rowDrag: ProductGridRowDrag<T> | undefined
): typeof props {
  if (!rowDrag) {
    return props;
  }
  const hostCanDrag = props.canDragRow;
  return {
    ...props,
    canDragRow: (item) =>
      rowDrag.canDragRow(item) && (hostCanDrag?.(item) ?? true),
    primaryRowGesture: undefined,
    renderLeadingUtilityInWide: true,
    rowDragHandleOnly: true,
    rowDragPreviewCount: props.rowDragPreviewCount ?? rowDrag.previewCount,

    rowDragPreviewLabel:
      props.rowDragPreviewLabel ??
      (rowDrag.previewCount ? rowDrag.getRowLabel : undefined),
  };
}

function rowDragRail<T>(
  hostHandle: GridTableV2LeadingRailHandle<T> | undefined,
  rowDrag: ProductGridRowDrag<T> | undefined
): GridTableV2LeadingRailHandle<T> | undefined {
  if (!rowDrag) {
    return hostHandle;
  }
  return {
    renderHandle: (item) => {
      if (!rowDrag.canDragRow(item)) {
        return null;
      }
      const own = rowDrag.renderHandle?.(item);
      if (own !== undefined) {
        return own;
      }
      return (
        <ListRowDragHandle
          rowLabel={rowDrag.getRowLabel(item)}
          tabStop={rowDrag.handleTabStop === true}
        />
      );
    },
  };
}

function leadingUtilityRenderer<T>({
  favorite,
  gripRail,
  props,
  rail,
}: {
  favorite: ProductGridFavoriteController<T> | undefined;
  gripRail: GridTableV2LeadingRailHandle<T> | undefined;
  props: Pick<GridTableV2Props<T>, "renderLeadingUtility">;
  rail: GridTableV2LeadingRailHandle<T> | undefined;
}): GridTableV2Props<T>["renderLeadingUtility"] {
  if (gripRail) {
    return (item, context) =>
      context.isNarrowList ? null : gripRail.renderHandle?.(item);
  }
  if (!(favorite || rail)) {
    return props.renderLeadingUtility;
  }
  return (item, context) => {
    const utility = (
      <>
        {favorite
          ? renderProductGridFavoriteCell(favorite, item, context.isNarrowList)
          : null}
        {props.renderLeadingUtility?.(item, context)}
      </>
    );
    if (context.isNarrowList) {
      return utility;
    }
    return (
      <GridTableV2LeadingRail handle={rail?.renderHandle?.(item)}>
        {utility}
      </GridTableV2LeadingRail>
    );
  };
}

function leadingRails<T>(
  favorite: ProductGridFavoriteController<T> | undefined,
  hostHandle: GridTableV2LeadingRailHandle<T> | undefined,
  rowDrag: ProductGridRowDrag<T> | undefined
): {
  gripRail: GridTableV2LeadingRailHandle<T> | undefined;
  rail: GridTableV2LeadingRailHandle<T> | undefined;
} {
  if (rowDrag?.gripOnly === true && !(favorite || hostHandle)) {
    return { gripRail: rowDragRail(undefined, rowDrag), rail: undefined };
  }
  return { gripRail: undefined, rail: rowDragRail(hostHandle, rowDrag) };
}

function leadingTrackTemplate(
  gridTemplateColumns: string,
  hasLeadingTrack: boolean
): string {
  if (hasLeadingTrack) {
    return withFavoriteTrack(gridTemplateColumns);
  }

  const tracks = splitGridTracks(gridTemplateColumns);
  return tracks[0] === GRID_TABLE_V2_FAVORITE_TRACK
    ? tracks.slice(1).join(" ")
    : gridTemplateColumns;
}
